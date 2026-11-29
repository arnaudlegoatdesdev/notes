import { useState } from "react";

export default function AttachmentVideo({ url, name, onDownload, downloading }: {
  url: string; name: string; onDownload: () => void; downloading: boolean;
}) {
  const [failed, setFailed] = useState(false);
  return (
    <div className="video-player">
      {failed ? <p className="modal-copy" role="alert">Ce format ne peut pas être lu ici. Téléchargez la vidéo pour l’ouvrir.</p> :
        <video src={url} controls playsInline preload="metadata" aria-label={name} onError={() => setFailed(true)} />}
      <button type="button" className="button secondary" onClick={onDownload} disabled={downloading}>
        Télécharger la vidéo
      </button>
    </div>
  );
}
