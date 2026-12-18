import React from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { FileText, Image as ImageIcon, ScanText } from 'lucide-react';

const categories = [
  { to: '/tools/documents', label: 'Documents', hint: 'Merge, split & convert PDFs', icon: FileText },
  { to: '/tools/images', label: 'Images', hint: 'Convert image formats', icon: ImageIcon },
  { to: '/tools/text', label: 'Text', hint: 'Extract text from images', icon: ScanText },
];

export default function ToolsLayout() {
  return (
    <div className="tools-shell">
      <nav className="tools-rail" aria-label="Tool categories">
        <p className="tools-rail-title">Tools</p>
        {categories.map(({ to, label, hint, icon: Icon }) => (
          <NavLink key={to} to={to} className="tools-rail-link">
            <span className="tools-rail-icon">
              <Icon size={18} strokeWidth={1.7} />
            </span>
            <span className="tools-rail-text">
              <strong>{label}</strong>
              <small>{hint}</small>
            </span>
          </NavLink>
        ))}
      </nav>
      <div className="tools-outlet">
        <Outlet />
      </div>
    </div>
  );
}
