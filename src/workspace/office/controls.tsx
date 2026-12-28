/** Settings for spreadsheets, tables and emails. */
import React from 'react';
import { Choice } from '../fields';
import type { ControlProps } from '../toolActions';

export const PaperSize: React.FC<ControlProps> = ({ options: o, set }) => <Choice label="Page size" value={o.paper} onChange={(paper) => set({ paper })} options={[['a4', 'A4'], ['letter', 'Letter']]} />;
export const SheetControls: React.FC<ControlProps> = (props) => (
  <>
    <PaperSize {...props} />
    <Choice label="Lines between cells" value={props.options.lines} onChange={(lines) => props.set({ lines })} options={[['light', 'Light'], ['file', 'As in the file']]} />
  </>
);
export const CsvControls: React.FC<ControlProps> = ({ options: o, set }) => (
  <>
    <Choice label="Between columns" value={o.mark} onChange={(mark) => set({ mark })} options={[[',', 'Comma'], [';', 'Semicolon'], ['\t', 'Tab']]} />
    <Choice label="Numbers" value={o.numbers} onChange={(numbers) => set({ numbers })} options={[['shown', 'As shown'], ['full', 'Full value']]} />
  </>
);
export const TakeControls: React.FC<ControlProps> = ({ options: o, set }) => <Choice label="Take" value={o.take} onChange={(take) => set({ take })} options={[['tables', 'Tables'], ['all', 'Everything']]} />;
export const TablesControls: React.FC<ControlProps> = ({ options: o, set }) => <Choice label="Tables" value={o.sheets} onChange={(sheets) => set({ sheets })} options={[['each', 'A sheet each'], ['one', 'All on one sheet']]} />;
export const MailControls: React.FC<ControlProps> = (props) => (
  <>
    <Choice label="Attachments" value={props.options.attached} onChange={(attached) => props.set({ attached })} options={[['beside', 'Save beside it'], ['end', 'Add as pages'], ['list', 'Only list them']]} />
    <PaperSize {...props} />
  </>
);
