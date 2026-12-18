import React, { DragEvent, FormEvent, useEffect, useMemo, useState } from 'react';
import ReactPlayer from 'react-player';
import { Download, Film, Link2, Play } from 'lucide-react';
import { API_BASE_URL } from '../apiConfig';

type VideoQuality = {
  quality?: string;
  itag?: number;
};

type VideoInfo = {
  title: string;
  thumbnail: string;
  duration: string;
  qualities: VideoQuality[];
  source: string;
};

const VideoDownload = () => {
  const [url, setUrl] = useState('');
  const [info, setInfo] = useState<VideoInfo | null>(null);
  const [quality, setQuality] = useState('');
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);

  const localPreview = useMemo(() => (file ? URL.createObjectURL(file) : ''), [file]);
  useEffect(() => () => {
    if (localPreview) URL.revokeObjectURL(localPreview);
  }, [localPreview]);

  const canPlayUrl = url.trim().length > 0 && !file;

  const findVideo = async (event: FormEvent) => {
    event.preventDefault();
    if (!url.trim()) {
      setStatus('Paste a video link first.');
      return;
    }
    setLoading(true);
    setStatus('');
    setInfo(null);
    try {
      const response = await fetch(`${API_BASE_URL}/video-info`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: url.trim() }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || 'Unable to read video');
      setInfo(data);
      setQuality(data.qualities?.[0]?.quality ?? '');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Unable to reach the video service.');
    } finally {
      setLoading(false);
    }
  };

  const downloadVideo = async () => {
    if (!info || !quality) return;
    setStatus('Preparing download...');
    try {
      const response = await fetch(`${API_BASE_URL}/download`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: url.trim(), quality: { quality } }),
      });
      if (!response.ok) throw new Error('Unable to download video');
      const blob = await response.blob();
      const downloadUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = downloadUrl;
      anchor.download = `${info.title.replace(/[^\w\s-]/g, '')}.mp4`;
      anchor.click();
      URL.revokeObjectURL(downloadUrl);
      setStatus('Download started.');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Unable to download video.');
    }
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    const dropped = Array.from(event.dataTransfer.files ?? []).find((item) => item.type.startsWith('video/'));
    if (dropped) {
      setFile(dropped);
      setInfo(null);
      setStatus(`Previewing ${dropped.name}`);
      return;
    }
    const link = event.dataTransfer.getData('text/uri-list') || event.dataTransfer.getData('text/plain');
    if (link) {
      setFile(null);
      setUrl(link.trim());
      setStatus('');
    }
  };

  const clearPreview = () => {
    setFile(null);
    setInfo(null);
    setUrl('');
    setStatus('');
  };

  return (
    <main className="tool-page">
      <div className="container">
        <div className="workspace-heading">
          <p className="eyebrow">Media workspace</p>
          <h1>Video tools</h1>
          <p className="workspace-note">Paste a link to preview and download, or drop a local video to play it.</p>
        </div>

        <div className="video-studio">
          <section
            className={`video-stage${dragging ? ' is-dragging' : ''}`}
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
            aria-label="Video preview"
          >
            {file ? (
              <video className="video-frame" src={localPreview} controls />
            ) : canPlayUrl ? (
              <div className="video-frame video-player">
                <ReactPlayer url={url} controls width="100%" height="100%" />
              </div>
            ) : (
              <div className="video-empty">
                <span className="video-empty-icon">
                  <Play size={22} strokeWidth={1.7} />
                </span>
                <strong>Drop a video or link to preview</strong>
                <span>Paste a URL on the right, or drag a file or link here</span>
              </div>
            )}
          </section>

          <aside className="video-panel">
            <form onSubmit={findVideo} className="video-form">
              <label className="form-label">
                Video link
                <span className="video-input">
                  <Link2 size={16} strokeWidth={1.7} />
                  <input
                    className="form-control"
                    type="url"
                    value={url}
                    onChange={(event) => {
                      setUrl(event.target.value);
                      if (file) setFile(null);
                    }}
                    placeholder="https://..."
                  />
                </span>
              </label>
              <button className="btn btn-primary workspace-button" type="submit" disabled={loading}>
                {loading ? 'Checking...' : 'Check video'}
              </button>
            </form>

            {(file || url) && (
              <button className="btn btn-outline-primary btn-sm mt-2" type="button" onClick={clearPreview}>
                Clear
              </button>
            )}

            {status && <p className="status-message" role="status">{status}</p>}

            {file && (
              <div className="video-meta">
                <span className="video-meta-icon"><Film size={18} strokeWidth={1.7} /></span>
                <div>
                  <strong>{file.name}</strong>
                  <small>{(file.size / (1024 * 1024)).toFixed(1)} MB · local preview</small>
                </div>
              </div>
            )}

            {info && (
              <div className="video-meta-block">
                {info.thumbnail && <img className="video-thumb" src={info.thumbnail} alt="" />}
                <h2>{info.title}</h2>
                <p className="video-source">Source: {info.source}</p>
                <label className="form-label">
                  Quality
                  <select className="form-select mt-2" value={quality} onChange={(event) => setQuality(event.target.value)}>
                    {info.qualities.map((option) => (
                      <option key={option.quality ?? option.itag} value={option.quality}>
                        {option.quality ?? 'Default'}
                      </option>
                    ))}
                  </select>
                </label>
                <button className="btn btn-primary workspace-button" type="button" onClick={downloadVideo}>
                  <Download size={16} strokeWidth={1.8} /> Download
                </button>
              </div>
            )}
          </aside>
        </div>
      </div>
    </main>
  );
};

export default VideoDownload;
