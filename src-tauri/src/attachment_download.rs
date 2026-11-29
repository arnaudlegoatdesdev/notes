use std::{io::Write, path::PathBuf, sync::Mutex};
use tauri::{
    ipc::{InvokeBody, Request},
    AppHandle, Manager, WebviewWindow,
};
use tauri_plugin_dialog::DialogExt;

const CHUNK_SIZE: usize = 1024 * 1024;
const INTERRUPTED: &str = "L’enregistrement du fichier a été interrompu.";
const UNAVAILABLE: &str = "Cet enregistrement n’est plus disponible.";
const WRITE_FAILED: &str = "Impossible d’enregistrer le fichier à cet emplacement. Vérifiez l’espace disponible et les permissions.";

#[derive(Default)]
pub struct AttachmentDownloads(Mutex<Option<PendingDownload>>);

struct PendingDownload {
    id: String,
    path: PathBuf,
    temporary: tempfile::NamedTempFile,
    size: u64,
    written: u64,
}

impl PendingDownload {
    fn new(id: String, path: PathBuf, size: u64) -> Result<Self, String> {
        let directory = path.parent().ok_or(WRITE_FAILED)?;
        let temporary = tempfile::NamedTempFile::new_in(directory).map_err(|_| WRITE_FAILED)?;
        Ok(Self {
            id,
            path,
            temporary,
            size,
            written: 0,
        })
    }

    fn append(&mut self, bytes: &[u8]) -> Result<(), String> {
        if bytes.is_empty()
            || bytes.len() > CHUNK_SIZE
            || bytes.len() as u64 > self.size - self.written
        {
            return Err("Le bloc de fichier reçu est invalide.".into());
        }
        self.temporary.write_all(bytes).map_err(|_| WRITE_FAILED)?;
        self.written += bytes.len() as u64;
        Ok(())
    }

    fn finish(self) -> Result<(), String> {
        if self.written != self.size {
            return Err("Le fichier reçu est incomplet.".into());
        }
        self.temporary
            .as_file()
            .sync_all()
            .map_err(|_| WRITE_FAILED)?;
        self.temporary
            .persist(self.path)
            .map_err(|_| WRITE_FAILED)?;
        Ok(())
    }
}

#[tauri::command]
pub async fn begin_attachment_download(
    app: AppHandle,
    window: WebviewWindow,
    name: String,
    size: u64,
) -> Result<Option<String>, String> {
    let name = if name.trim().is_empty()
        || name == "."
        || name == ".."
        || name.contains(['/', '\\', ':', '*', '?', '"', '<', '>', '|'])
        || name.chars().any(char::is_control)
    {
        "Fichier".into()
    } else {
        name
    };
    tauri::async_runtime::spawn_blocking(move || {
        let Some(path) = app
            .dialog()
            .file()
            .set_parent(&window)
            .set_title("Enregistrer le fichier")
            .set_file_name(name)
            .blocking_save_file()
        else {
            return Ok(None);
        };
        let path = path
            .into_path()
            .map_err(|_| "L’emplacement sélectionné est invalide.")?;
        let state = app.state::<AttachmentDownloads>();
        let mut pending = state.0.lock().map_err(|_| INTERRUPTED)?;
        if pending.is_some() {
            return Err("Un enregistrement est déjà en cours.".into());
        }
        let id = format!("{:032x}", rand::random::<u128>());
        *pending = Some(PendingDownload::new(id.clone(), path, size)?);
        Ok(Some(id))
    })
    .await
    .map_err(|_| INTERRUPTED.to_string())?
}

#[tauri::command]
pub async fn append_attachment_download(
    app: AppHandle,
    request: Request<'_>,
) -> Result<(), String> {
    let id = request
        .headers()
        .get("x-notes-download")
        .and_then(|header| header.to_str().ok())
        .filter(|id| id.len() == 32)
        .ok_or(UNAVAILABLE)?
        .to_owned();
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("Le bloc de fichier reçu est invalide.".into());
    };
    if bytes.is_empty() || bytes.len() > CHUNK_SIZE {
        return Err("Le bloc de fichier reçu est invalide.".into());
    }
    let bytes = bytes.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AttachmentDownloads>();
        let mut pending = state.0.lock().map_err(|_| INTERRUPTED)?;
        let download = pending
            .as_mut()
            .filter(|download| download.id == id)
            .ok_or(UNAVAILABLE)?;
        if let Err(error) = download.append(&bytes) {
            pending.take();
            return Err(error);
        }
        Ok(())
    })
    .await
    .map_err(|_| INTERRUPTED.to_string())?
}

#[tauri::command]
pub async fn finish_attachment_download(app: AppHandle, id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AttachmentDownloads>();
        let mut pending = state.0.lock().map_err(|_| INTERRUPTED)?;
        if !pending.as_ref().is_some_and(|download| download.id == id) {
            return Err(UNAVAILABLE.into());
        }
        let download = pending.take().ok_or(UNAVAILABLE)?;
        download.finish()
    })
    .await
    .map_err(|_| INTERRUPTED.to_string())?
}

#[tauri::command]
pub fn cancel_attachment_download(app: AppHandle, id: String) -> Result<(), String> {
    let state = app.state::<AttachmentDownloads>();
    let mut pending = state.0.lock().map_err(|_| INTERRUPTED)?;
    if pending.as_ref().is_some_and(|download| download.id == id) {
        pending.take();
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_chunks_and_replaces_an_existing_file_only_after_completion() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("photo.png");
        std::fs::write(&path, [1, 2, 3]).unwrap();
        let mut download = PendingDownload::new("test".into(), path.clone(), 3).unwrap();
        download.append(&[0, 4]).unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), [1, 2, 3]);
        download.append(&[5]).unwrap();
        download.finish().unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), [0, 4, 5]);
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[test]
    fn removes_incomplete_download_and_keeps_the_existing_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("photo.png");
        std::fs::write(&path, [1, 2, 3]).unwrap();
        let mut download = PendingDownload::new("test".into(), path.clone(), 3).unwrap();
        download.append(&[0]).unwrap();
        assert!(download.append(&[4, 5, 6]).is_err());
        assert!(download.finish().is_err());
        assert_eq!(std::fs::read(&path).unwrap(), [1, 2, 3]);
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
    }
}
