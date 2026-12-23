//! What this PC offers a model, and the engine Faber can bring for it: `llama-server` from llama.cpp's own releases, one
//! fixed build whose files are known by their digest. Nothing is fetched until the person asks (R622).
use super::hub::RemoteFile;
use super::{Runner, SERVER};
use serde::Serialize;
use std::path::{Path, PathBuf};

/// Memory in MB: the PC's own, and its best graphics card's (0 without one).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Pc {
    pub memory: u64,
    pub graphics: u64,
    /// An NVIDIA card whose driver runs the CUDA build.
    pub cuda: bool,
}

/// The first driver that runs programs made for CUDA 13.
const CUDA_DRIVER: u32 = 58_000;

impl Pc {
    pub fn read() -> Pc {
        let mut system = sysinfo::System::new();
        system.refresh_memory();
        let cards = faber_winproc::cards();
        Pc {
            memory: system.total_memory() / (1024 * 1024),
            graphics: cards.iter().map(|card| card.total_mb).max().unwrap_or(0),
            cuda: cards.iter().any(|card| card.nvidia && card.driver >= CUDA_DRIVER),
        }
    }
}

/// How well a model fits in a PC.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Fit {
    No,
    Tight,
    Good,
}

/// `size` is what has to be in memory, in MB. A mixture of experts runs well with most of it in normal memory; any other
/// model slows down as soon as it leaves the card, where 3 GB more go to the conversation and the screen.
pub fn fit(size: u64, experts: bool, pc: &Pc) -> Fit {
    if experts && pc.graphics >= 4_000 && size <= pc.graphics + pc.memory / 2 {
        return Fit::Good;
    }
    if !experts && size + 3_000 <= pc.graphics {
        return Fit::Good;
    }
    let most = pc.graphics + if experts { pc.memory * 3 / 4 } else { pc.memory / 2 };
    if size <= most { Fit::Tight } else { Fit::No }
}

/// llama.cpp's build, by its number.
const BUILD: u32 = 13_489;

struct Pinned {
    name: &'static str,
    size: u64,
    sha256: &'static str,
}

const CUDA: &[Pinned] = &[
    Pinned {
        name: "llama-b13489-bin-win-cuda-13.5-x64.zip",
        size: 240_125_921,
        sha256: "cc709e3456156fa67d951a5b745989fd89dfa738ffdaa4fdadba1c80bbf4375f",
    },
    Pinned {
        name: "cudart-llama-bin-win-cuda-13.5-x64.zip",
        size: 426_314_199,
        sha256: "c2bf4cc202bfbaaa7a0b75f5082457c3811326947bb216059b72839d844e9cba",
    },
];
/// Any other card, and the processor alone when there is none.
const VULKAN: &[Pinned] = &[Pinned {
    name: "llama-b13489-bin-win-vulkan-x64.zip",
    size: 31_021_227,
    sha256: "62464300050f537e665986b54210ea7018cb3069a632ad09218221598a8649eb",
}];

/// The engine's folder and the files it is made of, for this PC. None where Faber brings none.
pub fn engine_files(data: &Path, pc: &Pc) -> Option<(PathBuf, Vec<RemoteFile>)> {
    if !cfg!(all(windows, target_arch = "x86_64")) {
        return None;
    }
    let (kind, files) = if pc.cuda { ("cuda", CUDA) } else { ("vulkan", VULKAN) };
    let files = files.iter().map(|file| RemoteFile {
        path: file.name.into(),
        url: format!("https://github.com/ggml-org/llama.cpp/releases/download/b{BUILD}/{}", file.name),
        size: file.size,
        sha256: file.sha256.into(),
    });
    Some((folder(data).join(format!("b{BUILD}-{kind}")), files.collect()))
}

/// Under Faber's records of the person's decisions, which no agent may write to in any mode: what is here runs without a card
/// (`permissions::FABER_RECORDS`).
fn folder(data: &Path) -> PathBuf {
    data.join("faber-trust").join("local-engine")
}

/// The engine Faber brought: its folder and whether it is the build this Faber was made with. The newest wins.
pub fn own_engine(data: &Path) -> Option<(Runner, bool)> {
    let entries = std::fs::read_dir(folder(data)).ok()?.flatten().map(|entry| entry.path());
    let (build, folder) = entries
        .filter(|path| path.join(SERVER).is_file())
        .filter_map(|path| Some((path.file_name()?.to_str()?.strip_prefix('b')?.split_once('-')?.0.parse::<u32>().ok()?, path)))
        .max()?;
    Some((Runner { program: folder.join(SERVER), libraries: vec![folder] }, build >= BUILD))
}

/// Opens the downloaded archives, which wait inside `target`, into the engine that takes their place there, and deletes them with
/// the older engines nobody is using. A failure leaves everything as it was.
pub fn install_engine(archives: &[PathBuf], target: &Path) -> Result<(), &'static str> {
    let above = target.parent().ok_or("error.localModel.engineInstall")?;
    let staging = above.join(".staging");
    let result = swap_engine(archives, target, above, &staging);
    if result.is_err() {
        // More than a gigabyte, and a full disk may be what went wrong.
        let _ = std::fs::remove_dir_all(&staging);
    }
    result
}

fn swap_engine(archives: &[PathBuf], target: &Path, above: &Path, staging: &Path) -> Result<(), &'static str> {
    let failed = |_| "error.localModel.engineInstall";
    if staging.exists() {
        std::fs::remove_dir_all(staging).map_err(failed)?;
    }
    std::fs::create_dir_all(staging).map_err(failed)?;
    for archive in archives {
        let file = std::fs::File::open(archive).map_err(failed)?;
        crate::install::extract_zip(file, staging).map_err(|why| {
            eprintln!("faber: the engine of the local models did not unpack: {why}");
            "error.localModel.engineInstall"
        })?;
    }
    if !staging.join(SERVER).is_file() {
        return Err("error.localModel.engineInstall");
    }
    let aside = above.join(".old");
    let _ = std::fs::remove_dir_all(&aside);
    if target.exists() {
        std::fs::rename(target, &aside).map_err(failed)?;
    }
    if !moved(staging, target) {
        let _ = std::fs::rename(&aside, target);
        return Err("error.localModel.engineInstall");
    }
    let _ = std::fs::remove_dir_all(&aside);
    archives.iter().for_each(|archive| drop(std::fs::remove_file(archive)));
    for old in std::fs::read_dir(above).into_iter().flatten().flatten().map(|entry| entry.path()) {
        // Windows moves the folder of a program that runs and keeps the files it uses: the next install takes what is left.
        if old != target && old.is_dir() && std::fs::rename(&old, &aside).is_ok() {
            let _ = std::fs::remove_dir_all(&aside);
        }
    }
    Ok(())
}

/// An antivirus reads files that were just written, and until it is done Windows does not move their folder.
fn moved(from: &Path, to: &Path) -> bool {
    (0..20).any(|again| {
        if again > 0 {
            std::thread::sleep(std::time::Duration::from_millis(500));
        }
        std::fs::rename(from, to).is_ok()
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn a_mixture_of_experts_may_wait_in_normal_memory_and_another_model_may_not() {
        let pc = Pc { memory: 36_000, graphics: 8_151, cuda: true };
        assert_eq!(fit(21_600, true, &pc), Fit::Good);
        assert_eq!(fit(30_000, true, &pc), Fit::Tight);
        assert_eq!(fit(40_000, true, &pc), Fit::No);
        assert_eq!(fit(5_000, false, &pc), Fit::Good);
        assert_eq!(fit(9_000, false, &pc), Fit::Tight, "past the card it still runs, slowly");
        assert_eq!(fit(60_000, false, &pc), Fit::No);
        assert_eq!(fit(21_600, true, &Pc { memory: 32_000, ..Default::default() }), Fit::Tight, "without a card it reads slowly");
    }

    #[test]
    fn the_newest_engine_faber_brought_wins_and_an_older_one_asks_for_the_update() {
        let data = tempfile::tempdir().unwrap();
        assert_eq!(own_engine(data.path()), None);
        let put = |name: &str| {
            let folder = folder(data.path()).join(name);
            std::fs::create_dir_all(&folder).unwrap();
            std::fs::write(folder.join(SERVER), "").unwrap();
            folder
        };
        put("b9999-cuda");
        std::fs::create_dir_all(folder(data.path()).join("b99999-cuda")).unwrap();
        assert!(!own_engine(data.path()).unwrap().1, "an unfinished one does not count");
        let now = put(&format!("b{BUILD}-cuda"));
        assert_eq!(own_engine(data.path()), Some((Runner { program: now.join(SERVER), libraries: vec![now] }, true)));
    }

    #[test]
    fn an_engine_is_whole_or_it_is_not_there() {
        let data = tempfile::tempdir().unwrap();
        let zip = |name: &str, files: &[&str]| {
            let path = data.path().join(name);
            let mut zip = zip::ZipWriter::new(std::fs::File::create(&path).unwrap());
            for file in files {
                zip.start_file(*file, zip::write::SimpleFileOptions::default()).unwrap();
                zip.write_all(b"x").unwrap();
            }
            zip.finish().unwrap();
            path
        };
        let target = folder(data.path()).join("b2-cuda");
        let older = folder(data.path()).join("b1-cuda");
        std::fs::create_dir_all(&older).unwrap();
        let wrong = install_engine(&[zip("libraries.zip", &["cudart.dll"])], &target);
        assert_eq!(wrong, Err("error.localModel.engineInstall"));
        assert!(!target.exists() && older.exists() && !folder(data.path()).join(".staging").exists());
        let archives = [zip("server.zip", &[SERVER]), zip("more.zip", &["cudart.dll"])];
        install_engine(&archives, &target).unwrap();
        assert!(target.join(SERVER).is_file() && target.join("cudart.dll").is_file());
        assert!(!archives[0].exists() && !older.exists());
    }
}
