import React, { ChangeEvent, DragEvent, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { PDFDocument } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist';
import mammoth from 'mammoth';
import { jsPDF } from 'jspdf';

const tools = [
  { slug: 'merge', title: 'Merge PDFs', description: 'Combine PDF files into one document.', icon: 'M' },
  { slug: 'split', title: 'Split PDFs', description: 'Create separate PDFs from selected pages.', icon: 'S' },
  { slug: 'compress', title: 'Compress PDF', description: 'Re-save a PDF with compact object streams.', icon: 'C' },
  { slug: 'to-image', title: 'PDF to image', description: 'Prepare PDF pages for image export.', icon: 'PI' },
  { slug: 'to-text', title: 'PDF to text', description: 'Extract text from a PDF document.', icon: 'PT' },
  { slug: 'word', title: 'Word to PDF', description: 'Convert a Word document to a PDF file.', icon: 'WP' },
];

const downloadBytes = (bytes: Uint8Array, name: string) => {
  const blob = new Blob([bytes], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  URL.revokeObjectURL(url);
};

const PDFTools = () => {
  const { tool } = useParams();
  const [files, setFiles] = useState<File[]>([]);
  const [status, setStatus] = useState('');
  const [pageRange, setPageRange] = useState('');
  const [dragging, setDragging] = useState(false);

  const active = tools.find((item) => item.slug === tool);
  const isOverview = !tool;
  const toolName = active?.title ?? 'PDF tool';

  const handleFiles = (event: ChangeEvent<HTMLInputElement>) => {
    setFiles(Array.from(event.target.files ?? []));
    setStatus('');
  };

  const handleDrop = (event: DragEvent<HTMLLabelElement>) => {
    event.preventDefault();
    setDragging(false);
    const dropped = Array.from(event.dataTransfer.files ?? []);
    if (dropped.length) {
      setFiles(tool === 'merge' ? dropped : dropped.slice(0, 1));
      setStatus('');
    }
  };

  const mergePDFs = async () => {
    if (files.length < 2) {
      setStatus('Choose at least two PDF files.');
      return;
    }
    setStatus('Merging...');
    try {
      const output = await PDFDocument.create();
      for (const file of files) {
        const source = await PDFDocument.load(await file.arrayBuffer());
        const pages = await output.copyPages(source, source.getPageIndices());
        pages.forEach((page) => output.addPage(page));
      }
      downloadBytes(await output.save(), 'merged.pdf');
      setStatus('Merge complete.');
    } catch {
      setStatus('Unable to merge these PDF files.');
    }
  };

  const splitPDF = async () => {
    if (files.length !== 1) {
      setStatus('Choose one PDF file.');
      return;
    }
    setStatus('Splitting...');
    try {
      const source = await PDFDocument.load(await files[0].arrayBuffer());
      const count = source.getPageCount();
      const indexes = pageRange
        ? pageRange
            .split(',')
            .map((value) => Number(value.trim()) - 1)
            .filter((index) => Number.isInteger(index) && index >= 0 && index < count)
        : source.getPageIndices();
      if (!indexes.length) {
        setStatus('Enter valid 1-based page numbers, separated by commas.');
        return;
      }
      for (const index of indexes) {
        const output = await PDFDocument.create();
        const [page] = await output.copyPages(source, [index]);
        output.addPage(page);
        downloadBytes(await output.save(), `page-${index + 1}.pdf`);
        await new Promise((resolve) => window.setTimeout(resolve, 150));
      }
      setStatus(`Created ${indexes.length} PDF${indexes.length === 1 ? '' : 's'}.`);
    } catch {
      setStatus('Unable to split this PDF file.');
    }
  };

  const compressPDF = async () => {
    if (files.length !== 1) {
      setStatus('Choose one PDF file.');
      return;
    }
    setStatus('Re-saving PDF...');
    try {
      const source = await PDFDocument.load(await files[0].arrayBuffer(), { updateMetadata: false });
      downloadBytes(await source.save({ useObjectStreams: true }), `compact-${files[0].name}`);
      setStatus('PDF re-saved.');
    } catch {
      setStatus('Unable to process this PDF file.');
    }
  };

  const pdfToText = async () => {
    if (files.length !== 1) {
      setStatus('Choose one PDF file.');
      return;
    }
    setStatus('Extracting text...');
    try {
      pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
        'pdfjs-dist/build/pdf.worker.min.mjs',
        import.meta.url,
      ).toString();
      const pdfDocument = await pdfjsLib.getDocument({ data: await files[0].arrayBuffer() }).promise;
      const sections: string[] = [];
      for (let pageNumber = 1; pageNumber <= pdfDocument.numPages; pageNumber += 1) {
        const page = await pdfDocument.getPage(pageNumber);
        const content = await page.getTextContent();
        sections.push(content.items.map((item) => ('str' in item ? item.str : '')).join(' '));
      }
      const text = sections.join('\n\n');
      const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const anchor = window.document.createElement('a');
      anchor.href = url;
      anchor.download = `${files[0].name.replace(/\.pdf$/i, '')}.txt`;
      anchor.click();
      URL.revokeObjectURL(url);
      setStatus(text ? 'Text extracted.' : 'No text found in this PDF.');
    } catch {
      setStatus('Unable to extract text from this PDF.');
    }
  };

  const pdfToImages = async () => {
    if (files.length !== 1) {
      setStatus('Choose one PDF file.');
      return;
    }
    setStatus('Rendering pages...');
    try {
      pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
        'pdfjs-dist/build/pdf.worker.min.mjs',
        import.meta.url,
      ).toString();
      const pdfDocument = await pdfjsLib.getDocument({ data: await files[0].arrayBuffer() }).promise;
      for (let pageNumber = 1; pageNumber <= pdfDocument.numPages; pageNumber += 1) {
        const page = await pdfDocument.getPage(pageNumber);
        const viewport = page.getViewport({ scale: 1.5 });
        const canvas = window.document.createElement('canvas');
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Canvas unavailable');
        await page.render({ canvasContext: context, viewport }).promise;
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
        if (!blob) throw new Error('Image creation failed');
        const url = URL.createObjectURL(blob);
        const anchor = window.document.createElement('a');
        anchor.href = url;
        anchor.download = `${files[0].name.replace(/\.pdf$/i, '')}-page-${pageNumber}.png`;
        anchor.click();
        URL.revokeObjectURL(url);
        await new Promise((resolve) => window.setTimeout(resolve, 150));
      }
      setStatus(`Rendered ${pdfDocument.numPages} page${pdfDocument.numPages === 1 ? '' : 's'}.`);
    } catch {
      setStatus('Unable to convert this PDF to images.');
    }
  };

  const wordToPDF = async () => {
    if (files.length !== 1) {
      setStatus('Choose one Word document.');
      return;
    }
    setStatus('Converting document...');
    try {
      const result = await mammoth.extractRawText({ arrayBuffer: await files[0].arrayBuffer() });
      const pdf = new jsPDF();
      const lines = pdf.splitTextToSize(result.value || ' ', 180);
      let page = 1;
      lines.forEach((line: string, index: number) => {
        if (index > 0 && index % 44 === 0) {
          pdf.addPage();
          page += 1;
        }
        pdf.text(line, 15, 15 + ((index % 44) * 6));
      });
      pdf.save(`${files[0].name.replace(/\.(docx?|doc)$/i, '')}.pdf`);
      setStatus(`Converted ${page} page${page === 1 ? '' : 's'}.`);
    } catch {
      setStatus('Unable to convert this Word document.');
    }
  };

  if (isOverview) {
    return (
      <main className="tool-page">
        <div className="container">
          <div className="tool-heading">
            <p className="eyebrow">Document workspace</p>
            <h1>PDF tools</h1>
            <p>Manage PDF files directly in your browser.</p>
          </div>
          <div className="row g-4">
            {tools.map((item) => (
              <div className="col-md-6 col-lg-4" key={item.slug}>
                <Link className="tool-card" to={`/tools/documents/${item.slug}`}>
                  <span className="tool-icon" aria-hidden="true">{item.icon}</span>
                  <div>
                    <h3>{item.title}</h3>
                    <p>{item.description}</p>
                    <span className="tool-link">Open tool <span aria-hidden="true">&rarr;</span></span>
                  </div>
                </Link>
              </div>
            ))}
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="tool-page">
      <div className="container">
        <div className="workspace-shell">
          <Link className="back-link" to="/tools/documents">&larr; All document tools</Link>
          <div className="workspace-heading">
            <p className="eyebrow">Document tool</p>
            <h1>{toolName}</h1>
          </div>
          <label
            className={`upload-zone${dragging ? ' is-dragging' : ''}`}
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
          >
            <input
              type="file"
              accept={tool === 'word' ? '.doc,.docx' : 'application/pdf'}
              multiple={tool === 'merge'}
              onChange={handleFiles}
            />
            <strong>{files.length ? files.map((file) => file.name).join(', ') : 'Choose file(s)'}</strong>
            <span>Or drag and drop files here</span>
          </label>
          {tool === 'split' && (
            <label className="form-label mt-4">
              Pages to split
              <input
                className="form-control mt-2"
                value={pageRange}
                onChange={(event) => setPageRange(event.target.value)}
                placeholder="Example: 1,3,5"
              />
            </label>
          )}
          {tool === 'merge' && (
            <button className="btn btn-primary workspace-button" type="button" onClick={mergePDFs}>Merge PDFs</button>
          )}
          {tool === 'split' && (
            <button className="btn btn-primary workspace-button" type="button" onClick={splitPDF}>Split PDF</button>
          )}
          {tool === 'compress' && (
            <button className="btn btn-primary workspace-button" type="button" onClick={compressPDF}>Re-save PDF</button>
          )}
          {tool === 'to-text' && (
            <button className="btn btn-primary workspace-button" type="button" onClick={pdfToText}>Extract text</button>
          )}
          {tool === 'to-image' && (
            <button className="btn btn-primary workspace-button" type="button" onClick={pdfToImages}>Convert pages</button>
          )}
          {tool === 'word' && (
            <button className="btn btn-primary workspace-button" type="button" onClick={wordToPDF}>Convert to PDF</button>
          )}
          {status && <p className="status-message" role="status">{status}</p>}
        </div>
      </div>
    </main>
  );
};

export default PDFTools;
