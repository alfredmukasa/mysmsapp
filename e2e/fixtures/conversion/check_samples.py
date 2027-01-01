"""Offline smoke test for the two trusted synthetic exports in editable modes.
Run python3 check_samples.py FOLDER. Requires Python 3.9+ and no extra packages.
This is deliberately limited to directly formatted DOCX output. A theme, style,
alternate markup or different layout needs independent inspection. This cannot
prove placement, readability, visual similarity or whether the logo is correct.
"""
import argparse
import posixpath
from pathlib import Path
from xml.etree import ElementTree as ET
from zipfile import ZipFile, BadZipFile
import sys

W = '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'
A = '{http://schemas.openxmlformats.org/drawingml/2006/main}'
R = '{http://schemas.openxmlformats.org/officeDocument/2006/relationships}'
EXPECTED = [('Item','Quantity','Total'), ('Notebook','2','$12.00'), ('Folder','1','$3.00')]
FILLS = ['093C4E', 'D0F4DF', 'FFF2DE']

def words(el):
    return ' '.join(''.join(i.text or '' for i in el.iter(W+'t')).split())

def inspect_doc(path, pdf):
    errors = []
    with ZipFile(path) as z:
        doc = ET.fromstring(z.read('word/document.xml'))
        rels = ET.fromstring(z.read('word/_rels/document.xml.rels'))
        targets = {r.get('Id'):r.get('Target') for r in rels
                   if r.get('Type','').endswith('/image') and r.get('TargetMode') != 'External'}
        linked = 0
        for draw in doc.iter(W+'drawing'):
            for image in draw.iter(A+'blip'):
                target = targets.get(image.get(R+'embed'))
                if not target:
                    continue
                name = posixpath.normpath(posixpath.join('word',target)).lstrip('/')
                if name in z.namelist() and z.getinfo(name).file_size:
                    linked += 1
        if linked != 1:
            errors.append(f'expected 1 embedded picture reference in the body, found {linked}')
        if 'Sample invoice' not in words(doc):
            errors.append('missing editable title')
        rows = []
        for table in doc.iter(W+'tbl'):
            candidates = [r.findall(W+'tc') for r in table.findall(W+'tr')]
            group = []
            for expected,fill in zip(EXPECTED,FILLS):
                for cells in candidates:
                    populated = [c for c in cells if words(c)]
                    if tuple(map(words,populated)) == expected:
                        group.append((populated,fill))
                        break
            if len(group)==3:
                rows = group
                break
        if not rows:
            errors.append('expected three editable rows with the original displayed values')
        for cells,fill in rows:
            for cell in cells:
                if not any(s.get(W+'fill','').upper()==fill for s in cell.findall(W+'tcPr/'+W+'shd')):
                    errors.append(f'cannot confirm explicit fill {fill} for {words(cell)}')
        if pdf:
            if 'Balancedue$15.00' not in words(doc).replace(' ',''):
                errors.append('missing editable balance')
            if not any(c.get(W+'val','').upper()=='BD253D' for c in doc.iter(W+'color')):
                errors.append('cannot confirm the explicit red balance colour')
            if rows:
                borders = [b for parent in list(table.iter(W+'tblBorders'))+list(table.iter(W+'tcBorders'))
                           for b in parent if b.get(W+'val') not in (None,'none','nil')]
                if not any(b.get(W+'color','').lower() in ('000000','auto') for b in borders):
                    errors.append('no explicit black or automatic grid border found on the invoice table')
    return errors

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('folder', type=Path)
    args = parser.parse_args()
    failed = False
    for name in ('sheet-test.docx','colour-test.docx'):
        try:
            errors = inspect_doc(args.folder / name, name.startswith('colour'))
        except (OSError, BadZipFile, KeyError, ET.ParseError) as exc:
            errors = [str(exc)]
        failed |= bool(errors)
        print(name, 'REVIEW' if errors else 'PASS (limited structural checks)')
        for msg in errors:
            print('  -',msg)
    print('Always open and compare the files visually. Do not use this check for image-only pages.')
    return int(failed)

if __name__ == '__main__':
    sys.exit(main())
