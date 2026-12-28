// A worktree and its Git metadata can be replaced independently. Capture both, including
// the private and shared directories of a linked worktree. Normal HEAD changes are allowed.
use crate::Result;
use std::{
    fs,
    io::{self, Read},
    os::unix::{
        ffi::OsStringExt,
        fs::{MetadataExt, OpenOptionsExt, PermissionsExt},
    },
    path::{Path, PathBuf},
    time::SystemTime,
};

const STALE: &str = "仓库或 Git 元数据已变化，请重新扫描。";

#[derive(Clone, PartialEq, Eq)]
struct Node(u64, u64, Option<SystemTime>);

fn node(meta: &fs::Metadata) -> Node {
    Node(meta.dev(), meta.ino(), meta.created().ok())
}
fn directory(path: &Path) -> Result<Node> {
    let meta = fs::symlink_metadata(path).map_err(|_| STALE)?;
    if !meta.is_dir() || path.canonicalize().ok().as_deref() != Some(path) {
        return Err(STALE.into());
    }
    Ok(node(&meta))
}

#[derive(Clone, PartialEq, Eq)]
struct Pointer(Node, i64, i64, PathBuf);

// Read only the small Git redirection records. Never follow a symlink or open a special file.
fn read_record(path: &Path) -> Result<(fs::Metadata, Vec<u8>)> {
    let meta = fs::symlink_metadata(path).map_err(|_| STALE)?;
    if !meta.is_file() || meta.len() > 8192 {
        return Err(STALE.into());
    }
    let file = fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)
        .map_err(|_| STALE)?;
    let opened = file.metadata().map_err(|_| STALE)?;
    if !opened.is_file() || node(&opened) != node(&meta) {
        return Err(STALE.into());
    }
    let mut data = Vec::new();
    file.take(8193).read_to_end(&mut data).map_err(|_| STALE)?;
    if data.len() as u64 != meta.len() {
        return Err(STALE.into());
    }
    while matches!(data.last(), Some(b'\n' | b'\r')) {
        data.pop();
    }
    Ok((meta, data))
}

fn pointer(path: &Path, prefix: &[u8]) -> Result<Pointer> {
    let (meta, data) = read_record(path)?;
    let dest = data
        .strip_prefix(prefix)
        .filter(|p| !p.is_empty() && !p.contains(&0))
        .ok_or(STALE)?;
    let target = path
        .parent()
        .ok_or(STALE)?
        .join(std::ffi::OsString::from_vec(dest.to_owned()))
        .canonicalize()
        .map_err(|_| STALE)?;
    Ok(Pointer(
        node(&meta),
        meta.ctime(),
        meta.ctime_nsec(),
        target,
    ))
}

#[derive(Clone, PartialEq, Eq)]
pub(crate) struct RepositoryIdentity {
    root: Node,
    marker: Option<Pointer>,
    git_dir: Node,
    common_pointer: Option<Pointer>,
    common: Node,
    objects: Node,
}

// Registration-only metadata. Never bind the live workspace identity to a particular commit.
#[derive(Clone, PartialEq, Eq)]
struct FileState {
    node: Node,
    size: u64,
    modified: (i64,i64),
    // Restoring mtime after an in-place rewrite changes ctime, even at the same length.
    changed: (i64,i64),
}

fn file_state(path: &Path) -> Result<Option<FileState>> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_file() && path.canonicalize().ok().as_deref() == Some(path) => {
            Ok(Some(FileState {
                node:node(&meta), size:meta.len(),
                modified:(meta.mtime(),meta.mtime_nsec()),
                changed:(meta.ctime(),meta.ctime_nsec()),
            }))
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        _ => Err(STALE.into()),
    }
}

#[derive(Clone, PartialEq, Eq)]
struct RefLink {
    name: PathBuf,
    file: Option<FileState>,
    value: Vec<u8>,
}

#[derive(Clone,Copy,PartialEq,Eq)]
pub(crate) enum RefFormat { Files, Reftable }

impl RefFormat {
    pub fn read(path:&Path)->Result<Self>{
        match crate::git::read_at(path,&["rev-parse","--show-ref-format"])?.as_str(){
            // Git versions predating reftable echo unrecognised rev-parse flags.
            "files" | "--show-ref-format" => Ok(Self::Files),
            "reftable" => Ok(Self::Reftable),
            _=>Err("无法识别 Git 引用存储格式。".into())
        }
    }
}

#[derive(Clone, PartialEq, Eq)]
pub(crate) struct RefState {
    pub format:RefFormat,
    pub commit: Option<String>,
    chain: Vec<RefLink>,
    storage: std::collections::BTreeMap<PathBuf, Option<FileState>>,
}

// For packed objects there may be no loose file to stat. Remember the local pack
// and index inventory, including additions, removals, and in-place rewrites.
fn record_directory(
    dir: &Path,
    files: &mut std::collections::BTreeMap<PathBuf, Option<FileState>>,
) -> Result<()> {
    match fs::symlink_metadata(dir) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
        Ok(meta) if meta.is_dir() && dir.canonicalize().ok().as_deref() == Some(dir) => {}
        _ => return Err(STALE.into()),
    }
    for entry in fs::read_dir(dir).map_err(|_| STALE)? {
        let path = entry.map_err(|_| STALE)?.path();
        if matches!(
            path.extension().and_then(|v| v.to_str()),
            Some("pack" | "idx" | "rev" | "bitmap" | "mtimes" | "ref" | "log")
        ) || path.ends_with("multi-pack-index")
        {
            files.insert(path.clone(), file_state(&path)?);
        } else if path.ends_with("multi-pack-index.d") {
            record_directory(&path, files)?;
        }
    }
    Ok(())
}

// Only registration checks the index. A subsequent legitimate staging operation
// must not invalidate the long-lived repository identity.
#[derive(Clone,PartialEq,Eq)]
pub(crate) struct IndexState {
    private: PathBuf,
    common: PathBuf,
    files:std::collections::BTreeMap<PathBuf,FileState>,
}

fn index_error(path:&Path)->String{
    format!("{} 的工作区索引不可读取或已变化，已停止登记。请检查仓库后重新选择。",path.display())
}

impl IndexState {
    pub fn capture(path:&Path,identity:&RepositoryIdentity)->Result<Self>{
        let private=identity.marker.as_ref().map(|v|v.3.clone()).unwrap_or_else(||path.join(".git"));
        let common=identity.common_pointer.as_ref().map(|v|v.3.clone()).unwrap_or_else(||private.clone());
        let mut files=std::collections::BTreeMap::new();
        if let Some(index)=file_state(&private.join("index")).map_err(|_|index_error(path))?{
            files.insert(PathBuf::from("index"),index);
            for entry in fs::read_dir(&private).map_err(|_|index_error(path))?{
                let name=entry.map_err(|_|index_error(path))?.file_name();
                if name.to_str().and_then(|n|n.strip_prefix("sharedindex.")).is_some_and(crate::git::valid_oid){
                    let stamp=file_state(&private.join(&name)).ok().flatten().ok_or_else(||index_error(path))?;
                    files.insert(name.into(),stamp);
                }
            }
        }
        Ok(Self{private,common,files})
    }

    pub fn verify(&self,path:&Path,identity:&RepositoryIdentity)->Result<()>{
        if self!=&Self::capture(path,identity)?{return Err(index_error(path));}
        Ok(())
    }

    pub fn check(&self,path:&Path,identity:&RepositoryIdentity)->Result<()>{
        self.verify(path,identity)?;
        if self.files.is_empty(){return Ok(());}
        // Git can freshen sharedindex.* timestamps even when optional locks are off.
        // Give ls-files a private Git directory and private index copies, not hard links.
        let tmp=tempfile::Builder::new().permissions(fs::Permissions::from_mode(0o700)).tempdir().map_err(|_|"无法创建私有临时目录来核对工作区索引，已停止登记。")?;
        let shadow=tmp.path();
        fs::write(shadow.join("HEAD"),b"ref: refs/heads/index-check\n").map_err(|_|index_error(path))?;
        for (name,expected) in &self.files {
            let input=fs::OpenOptions::new().read(true).custom_flags(libc::O_NOFOLLOW|libc::O_NONBLOCK)
                .open(self.private.join(name)).map_err(|_|index_error(path))?;
            let meta=input.metadata().map_err(|_|index_error(path))?;
            if !meta.is_file() || node(&meta)!=expected.node || meta.len()!=expected.size{
                return Err(index_error(path));
            }
            let mut output=fs::File::create_new(shadow.join(name)).map_err(|_|index_error(path))?;
            if io::copy(&mut input.take(expected.size),&mut output).map_err(|_|index_error(path))?!=expected.size {
                return Err(index_error(path));
            }
        }
        let mut cmd=crate::git::git_cmd(path);
        cmd.env("GIT_DIR",shadow).env("GIT_COMMON_DIR",&self.common)
            .env("GIT_WORK_TREE",path).env("GIT_INDEX_FILE",shadow.join("index"))
            .args(["--no-optional-locks","-c","core.fsmonitor=false","ls-files","--cached","--stage","-z"]);
        crate::git::check_silently(cmd).map_err(|_|index_error(path))?;
        self.verify(path,identity)
    }
}

impl RepositoryIdentity {
    pub(crate) fn ref_state(
        &self,
        path: &Path,
        head: &[u8],
        commit: Option<String>,
        format: RefFormat,
    ) -> Result<RefState> {
        let dot = path.join(".git");
        let private = self.marker.as_ref().map(|v| &v.3).unwrap_or(&dot);
        let common = self
            .common_pointer
            .as_ref()
            .map(|v| &v.3)
            .unwrap_or(private);
        let mut chain: Vec<RefLink> = Vec::new();
        let mut storage = std::collections::BTreeMap::new();
        // A reftable HEAD may be the literal placeholder refs/heads/.invalid.
        // Never walk that as a loose path. Git resolves the actual tip; track both
        // common refs and per-worktree HEAD tables, including same-commit switches.
        let mut value = if format==RefFormat::Files {head} else {&[]};
        while let Some(raw) = value.strip_prefix(b"ref:") {
            // Git also accepts tabs or multiple spaces after the colon in a loose symref.
            let target = raw.trim_ascii();
            let name = PathBuf::from(std::ffi::OsString::from_vec(target.to_vec()));
            if !target.starts_with(b"refs/")
                || target.iter().any(|byte| *byte <= b' ' || *byte == 127)
                || name
                    .components()
                    .any(|c| !matches!(c, std::path::Component::Normal(_)))
                || chain.len() >= 16
                || chain.iter().any(|link| link.name == name)
            {
                return Err(STALE.into());
            }
            let local = ["refs/bisect", "refs/worktree", "refs/rewritten"]
                .iter()
                .any(|prefix| name.starts_with(prefix));
            let file = if local { private } else { common }.join(&name);
            let stamp = file_state(&file)?;
            let content = if stamp.is_some() {
                read_record(&file)?.1
            } else {
                Vec::new()
            };
            chain.push(RefLink {
                name,
                file: stamp,
                value: content,
            });
            value = &chain.last().unwrap().value;
        }
        if format==RefFormat::Reftable {
            for base in [common,private] {
                let dir=base.join("reftable");
                let list=dir.join("tables.list");
                let stamp=file_state(&list)?;
                if base==common && stamp.is_none(){return Err(STALE.into());}
                storage.insert(list,stamp);
                record_directory(&dir,&mut storage)?;
                if private==common{break;}
            }
        }else if !chain.is_empty(){
            let packed=common.join("packed-refs");
            storage.insert(packed.clone(),file_state(&packed)?);
        }
        if let Some(oid) = &commit {
            if !crate::git::valid_oid(oid) {
                return Err(STALE.into());
            }
            let objects = common.join("objects");
            let loose = objects.join(&oid[..2]).join(&oid[2..]);
            let stamp = file_state(&loose)?;
            if stamp.is_none() {
                record_directory(&objects.join("pack"), &mut storage)?;
                let alternates = objects.join("info/alternates");
                if let Some(alternate) = file_state(&alternates)? {
                    // Alternate stores can be outside the scanned directory. Let Git check
                    // reachability instead of enumerating arbitrary paths from that file.
                    crate::git::read_at(path, &["cat-file", "-e", &format!("{oid}^{{commit}}")])?;
                    storage.insert(alternates, Some(alternate));
                }
            }
            storage.insert(loose, stamp);
        }
        Ok(RefState {
            format,
            commit,
            chain,
            storage,
        })
    }

    pub fn read(path: &Path) -> Result<Self> {
        Self::snapshot(path).map(|(identity, _)| identity)
    }

    // HEAD may legitimately change after registration, but not between preview and publish.
    pub fn snapshot(path: &Path) -> Result<(Self, Vec<u8>)> {
        let root = directory(path)?;
        let dot = path.join(".git");
        let marker = if fs::symlink_metadata(&dot).map_err(|_| STALE)?.is_dir() {
            None
        } else {
            Some(pointer(&dot, b"gitdir: ")?)
        };
        let actual = marker.as_ref().map(|v| &v.3).unwrap_or(&dot);
        let git_dir = directory(actual)?;
        let (_, head) = read_record(&actual.join("HEAD"))?;
        let symbolic = head.strip_prefix(b"ref: ").is_some_and(|name| {
            name.starts_with(b"refs/")
                && name.len() > 5
                && !name.iter().any(|c| *c <= b' ' || *c == 127)
        });
        let detached = matches!(head.len(), 40 | 64)
            && head.iter().all(u8::is_ascii_hexdigit)
            && head.iter().any(|c| *c != b'0');
        if !symbolic && !detached {
            return Err(STALE.into());
        }
        let link = actual.join("commondir");
        let common_pointer = match fs::symlink_metadata(&link) {
            Ok(_) => Some(pointer(&link, b"")?),
            Err(e) if e.kind() == io::ErrorKind::NotFound => None,
            Err(_) => return Err(STALE.into()),
        };
        let shared = common_pointer.as_ref().map(|v| &v.3).unwrap_or(actual);
        let common = directory(shared)?;
        let objects = directory(&shared.join("objects"))?;
        Ok((
            Self {
                root,
                marker,
                git_dir,
                common_pointer,
                common,
                objects,
            },
            head,
        ))
    }

    pub fn verify(&self, path: &Path) -> Result<()> {
        if self != &Self::read(path)? {
            return Err(STALE.into());
        }
        Ok(())
    }
}
