import React, { ChangeEvent, useState } from 'react';
import { createWorker } from 'tesseract.js';

const ImageToText = () => {
  const [file, setFile] = useState<File | null>(null);
  const [text, setText] = useState('');
  const [status, setStatus] = useState('');
  const [progress, setProgress] = useState(0);

  const extractText = async () => {
    if (!file) {
      setStatus('Choose an image first.');
      return;
    }
    setStatus('Loading text recognition...');
    setProgress(0);
    setText('');
    try {
      const worker = await createWorker('eng', 1, {
        logger: (message) => {
          if (message.status === 'recognizing text') setProgress(Math.round(message.progress * 100));
        },
      });
      const result = await worker.recognize(file);
      setText(result.data.text.trim());
      setStatus(result.data.text.trim() ? 'Text extracted.' : 'No readable text found.');
      await worker.terminate();
    } catch {
      setStatus('Unable to extract text from this image.');
    }
  };

  return (
    <main className="tool-page">
      <div className="container">
        <div className="workspace-shell">
          <p className="eyebrow">Text extraction</p>
          <h1>Image to text</h1>
          <label className="upload-zone">
            <input
              type="file"
              accept="image/*"
              onChange={(event: ChangeEvent<HTMLInputElement>) => {
                setFile(event.target.files?.[0] ?? null);
                setStatus('');
                setText('');
              }}
            />
            <strong>{file?.name ?? 'Choose an image'}</strong>
            <span>Recognition runs locally in your browser</span>
          </label>
          {progress > 0 && (
            <div className="progress mt-4" role="progressbar" aria-label="Text recognition progress">
              <div className="progress-bar" style={{ width: `${progress}%` }}>{progress}%</div>
            </div>
          )}
          <button className="btn btn-primary workspace-button" type="button" onClick={extractText}>
            Extract text
          </button>
          {status && <p className="status-message" role="status">{status}</p>}
          {text && <textarea className="form-control extracted-text" value={text} readOnly aria-label="Extracted text" />}
        </div>
      </div>
    </main>
  );
};

export default ImageToText;
