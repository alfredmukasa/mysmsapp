import React, { ChangeEvent, useState } from 'react';

const ImageConversion = () => {
  const [file, setFile] = useState<File | null>(null);
  const [format, setFormat] = useState<'image/png' | 'image/jpeg' | 'image/webp'>('image/png');
  const [status, setStatus] = useState('');

  const convertImage = async () => {
    if (!file) {
      setStatus('Choose an image first.');
      return;
    }
    setStatus('Converting...');
    try {
      const bitmap = await createImageBitmap(file);
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Canvas unavailable');
      context.drawImage(bitmap, 0, 0);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, format, 0.92));
      if (!blob) throw new Error('Conversion failed');
      const extension = format === 'image/jpeg' ? 'jpg' : format.split('/')[1];
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${file.name.replace(/\.[^.]+$/, '')}.${extension}`;
      anchor.click();
      URL.revokeObjectURL(url);
      setStatus('Conversion complete.');
    } catch {
      setStatus('Unable to convert this image.');
    }
  };

  return (
    <main className="tool-page">
      <div className="container">
        <div className="workspace-shell">
          <p className="eyebrow">Image workspace</p>
          <h1>Convert an image</h1>
          <label className="upload-zone">
            <input
              type="file"
              accept="image/*"
              onChange={(event: ChangeEvent<HTMLInputElement>) => {
                setFile(event.target.files?.[0] ?? null);
                setStatus('');
              }}
            />
            <strong>{file?.name ?? 'Choose an image'}</strong>
            <span>PNG, JPEG or WebP source</span>
          </label>
          <label className="form-label mt-4">
            Output format
            <select className="form-select mt-2" value={format} onChange={(event) => setFormat(event.target.value as typeof format)}>
              <option value="image/png">PNG</option>
              <option value="image/jpeg">JPEG</option>
              <option value="image/webp">WebP</option>
            </select>
          </label>
          <button className="btn btn-primary workspace-button" type="button" onClick={convertImage}>
            Convert and download
          </button>
          {status && <p className="status-message" role="status">{status}</p>}
        </div>
      </div>
    </main>
  );
};

export default ImageConversion;
