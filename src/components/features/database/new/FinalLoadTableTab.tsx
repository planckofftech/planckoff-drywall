'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { 
  FileSpreadsheet, 
  FileText,
  RefreshCw, 
  Database, 
  CheckCircle, 
  AlertTriangle, 
  Search, 
  ChevronLeft, 
  ChevronRight,
  Info,
  Edit3,
  Save,
  X,
  Download,
  Undo,
  Plus,
  Trash2
} from 'lucide-react';
import { useToast } from '@/components/ui/Toast';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';

interface FinalLoadTableTabProps {
  isActive: boolean;
}

interface ExcelColumn {
  id: string;
  parentHeader: string;
  subheader: string;
}

interface ParsedSheet {
  columns: ExcelColumn[];
  headers: { label: string; colspan: number }[];
  subheaders: string[];
  rows: Record<string, any>[];
}

export function FinalLoadTableTab({ isActive }: FinalLoadTableTabProps) {
  const toast = useToast();
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [downloadOpen, setDownloadOpen] = useState(false);
  
  const [data, setData] = useState<{
    sheetNames: string[];
    sheets: Record<string, ParsedSheet>;
    filePath: string;
    syncedDataCount: number;
  } | null>(null);
  
  const [sheets, setSheets] = useState<Record<string, ParsedSheet>>({});
  const [selectedSheet, setSelectedSheet] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize] = useState(25);

  // Fetch the data from local Excel API or load from cache
  const loadExcelData = async (silent = false, forceReset = false) => {
    if (!silent) setLoading(true);

    if (!forceReset) {
      const cached = localStorage.getItem('final_load_table_data');
      if (cached) {
        try {
          const parsed = JSON.parse(cached);
          if (parsed && parsed.sheets) {
            setData(parsed);
            setSheets(parsed.sheets);
            if (parsed.sheetNames && parsed.sheetNames.length > 0) {
              if (!parsed.sheetNames.includes(selectedSheet)) {
                setSelectedSheet(parsed.sheetNames[0]);
              }
            }
            if (!silent) {
              toast.success('Loaded saved draft from browser storage.');
            }
            return;
          }
        } catch (e) {
          console.error('Failed to parse cached load table:', e);
        }
      }
    }

    try {
      const response = await fetch('/api/final-load-table');
      if (!response.ok) {
        throw new Error(await response.text() || 'Failed to fetch excel data');
      }
      const json = await response.json();
      if (json.success && json.data) {
        setData(json.data);
        setSheets(json.data.sheets);
        localStorage.setItem('final_load_table_data', JSON.stringify(json.data));
        if (json.data.sheetNames && json.data.sheetNames.length > 0) {
          if (!json.data.sheetNames.includes(selectedSheet)) {
            setSelectedSheet(json.data.sheetNames[0]);
          }
        }
        if (!silent) {
          toast.success(forceReset ? 'Reset load table to original Excel data!' : 'Successfully loaded Excel data from local path!');
        }
      }
    } catch (error: any) {
      console.error(error);
      toast.error(error.message || 'Error reading local Excel file. Verify path exists.');
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    if (isActive) {
      loadExcelData(true, false);
    }
  }, [isActive]);

  // Save changes locally
  const handleSave = () => {
    if (!data) return;
    const updated = { ...data, sheets };
    setData(updated);
    localStorage.setItem('final_load_table_data', JSON.stringify(updated));
    setIsEditing(false);
    toast.success('Saved edits to draft.');
  };

  // Discard changes
  const handleCancel = () => {
    if (data) {
      setSheets(data.sheets);
    }
    setIsEditing(false);
    toast.info('Discarded unsaved edits.');
  };

  // Sync current sheet's data to Supabase
  const handleSyncToSupabase = async () => {
    if (!data || !selectedSheet) return;
    const sheet = sheets[selectedSheet];
    if (!sheet || sheet.rows.length === 0) {
      toast.error('No rows to sync in the current sheet.');
      return;
    }

    setSyncing(true);
    try {
      const response = await fetch('/api/final-load-table', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          rows: sheet.rows,
          columns: sheet.columns,
          headers: sheet.headers,
          subheaders: sheet.subheaders,
        }),
      });

      const result = await response.json();

      if (response.ok && result.success) {
        toast.success(`Successfully synced ${sheet.rows.length} rows to Supabase!`);
        // Refresh data to update syncedDataCount
        loadExcelData(true, false);
      } else {
        throw new Error(result.error || 'Failed to sync to database');
      }
    } catch (error: any) {
      console.error(error);
      toast.error(error.message || 'Error syncing data to Supabase.');
    } finally {
      setSyncing(false);
    }
  };

  // Export current table sheet to PDF
  const handleExportPDF = () => {
    const sheet = sheets[selectedSheet];
    if (!sheet || sheet.rows.length === 0) return;

    setLoading(true);
    try {
      const doc = new jsPDF({
        orientation: 'landscape',
        unit: 'mm',
        format: 'a4',
      });

      const pageWidth = doc.internal.pageSize.getWidth();
      const margin = 10;

      // Document title & metadata
      doc.setFont('Helvetica', 'bold');
      doc.setFontSize(14);
      doc.text(`Final Load Table - ${selectedSheet}`, margin, 15);

      doc.setFont('Helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(120, 120, 120);
      doc.text(`Exported on ${new Date().toLocaleDateString()} from Planckoff Estimator`, margin, 20);

      // AutoTable double headers
      const tableHeaders: any[] = [
        sheet.headers.map(h => ({
          content: h.label,
          colSpan: h.colspan,
          styles: { halign: 'center', fillColor: [51, 65, 85] as [number, number, number] }
        })),
        sheet.columns.map(col => col.subheader || '-')
      ];

      // Row mapping
      const tableRows = sheet.rows.map((row) => {
        return sheet.columns.map(col => 
          row[col.id] === null || row[col.id] === undefined ? '-' : String(row[col.id])
        );
      });

      autoTable(doc, {
        startY: 25,
        head: tableHeaders,
        body: tableRows,
        margin: { left: margin, right: margin },
        styles: { fontSize: 6.5, font: 'Helvetica', cellPadding: 1 },
        headStyles: { 
          fillColor: [71, 85, 105] as [number, number, number], 
          textColor: [255, 255, 255] as [number, number, number] 
        },
        theme: 'striped',
      });

      const pdfUrl = doc.output('bloburl');
      window.open(pdfUrl, '_blank');
      doc.save(`Final_Load_Table_${selectedSheet}.pdf`);
      toast.success('Successfully exported Load Table PDF!');
    } catch (e: any) {
      console.error(e);
      toast.error('Failed to export PDF.');
    } finally {
      setLoading(false);
    }
  };

  // Export current table sheet to Excel
  const handleExportExcel = () => {
    const sheet = sheets[selectedSheet];
    if (!sheet || sheet.rows.length === 0) return;

    try {
      const dataMatrix: any[][] = [];

      // Row 1: Headers (parent)
      const row1: string[] = [''];
      sheet.headers.forEach(h => {
        row1.push(h.label);
        for (let i = 1; i < h.colspan; i++) {
          row1.push('');
        }
      });
      dataMatrix.push(row1);

      // Row 2: Subheaders
      const row2 = ['#', ...sheet.columns.map(c => c.subheader || '-')];
      dataMatrix.push(row2);

      // Rows: Data
      sheet.rows.forEach((row, idx) => {
        const rowData = [
          idx + 1,
          ...sheet.columns.map(col => row[col.id] === null || row[col.id] === undefined ? '' : row[col.id])
        ];
        dataMatrix.push(rowData);
      });

      const ws = XLSX.utils.aoa_to_sheet(dataMatrix);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, selectedSheet);
      XLSX.writeFile(wb, `Final_Load_Table_${selectedSheet}.xlsx`);
      toast.success('Successfully exported Excel file!');
    } catch (e: any) {
      console.error(e);
      toast.error('Failed to export Excel.');
    }
  };

  // Cell editing logic
  const handleCellChange = (rowIdx: number, colId: string, value: string) => {
    if (!selectedSheet) return;
    setSheets(prev => {
      const sheet = prev[selectedSheet];
      if (!sheet) return prev;
      
      const updatedRows = sheet.rows.map((row, idx) => {
        if (idx !== rowIdx) return row;
        
        // Parse numeric values where applicable, leaving strings untouched
        const cleanVal = value.trim();
        const parsedVal = 
          cleanVal === '' 
            ? null 
            : (isNaN(Number(cleanVal)) || cleanVal.includes('-') || cleanVal.includes("'")) 
            ? cleanVal 
            : Number(cleanVal);
            
        return { ...row, [colId]: parsedVal };
      });

      return {
        ...prev,
        [selectedSheet]: {
          ...sheet,
          rows: updatedRows
        }
      };
    });
  };

  // Add a new row to table
  const addRow = () => {
    if (!selectedSheet) return;
    const sheet = sheets[selectedSheet];
    if (!sheet) return;

    const newRow: Record<string, any> = {};
    sheet.columns.forEach(col => {
      newRow[col.id] = '';
    });

    setSheets(prev => {
      const s = prev[selectedSheet];
      if (!s) return prev;
      return {
        ...prev,
        [selectedSheet]: {
          ...s,
          rows: [...s.rows, newRow]
        }
      };
    });
    toast.success('Added new table row');
  };

  // Delete a row from table
  const deleteRow = (rowIdx: number) => {
    if (!selectedSheet) return;
    setSheets(prev => {
      const s = prev[selectedSheet];
      if (!s) return prev;
      return {
        ...prev,
        [selectedSheet]: {
          ...s,
          rows: s.rows.filter((_, idx) => idx !== rowIdx)
        }
      };
    });
    toast.info('Deleted row');
  };

  // Get current sheet data
  const sheetData = useMemo(() => {
    if (!selectedSheet) return null;
    return sheets[selectedSheet] || null;
  }, [sheets, selectedSheet]);

  const rows = useMemo(() => {
    return sheetData?.rows || [];
  }, [sheetData]);

  const columns = useMemo(() => {
    return sheetData?.columns || [];
  }, [sheetData]);

  const headers = useMemo(() => {
    return sheetData?.headers || [];
  }, [sheetData]);

  // Filter rows based on search query
  const filteredRows = useMemo(() => {
    if (!searchQuery.trim()) return rows;
    const query = searchQuery.toLowerCase();
    return rows.filter((row) => {
      return Object.values(row).some((val) => 
        String(val ?? '').toLowerCase().includes(query)
      );
    });
  }, [rows, searchQuery]);

  // Handle pagination
  const totalPages = Math.ceil(filteredRows.length / pageSize);
  const paginatedRows = useMemo(() => {
    const startIndex = (currentPage - 1) * pageSize;
    return filteredRows.slice(startIndex, startIndex + pageSize);
  }, [filteredRows, currentPage, pageSize]);

  // Reset page on search or sheet change
  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, selectedSheet]);

  if (!isActive) return null;

  return (
    <div className="flex flex-col h-full bg-slate-50 overflow-hidden">
      {/* Tab Control Header */}
      <div className="bg-white border-b border-slate-200 px-6 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4 shrink-0">
        <div>
          <div className="flex items-center gap-2">
            <div className="p-2 bg-emerald-50 text-emerald-600 rounded-lg">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-slate-900">Final Load Table</h2>
            </div>
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex items-center gap-2">
          {data && data.sheetNames.length > 0 && (
            <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg border border-slate-200">
              <span className="text-xs font-semibold text-slate-500 px-2">Sheet:</span>
              <select
                value={selectedSheet}
                disabled={isEditing}
                onChange={(e) => setSelectedSheet(e.target.value)}
                className="bg-white text-xs font-medium text-slate-800 border border-slate-200 rounded px-2.5 py-1 focus:outline-none focus:ring-1 focus:ring-emerald-500 disabled:opacity-50"
              >
                {data.sheetNames.map((name) => (
                  <option key={name} value={name}>{name}</option>
                ))}
              </select>
            </div>
          )}

          {/* Search bar (hidden during editing) */}
          {!isEditing && (
            <div className="relative w-48 mx-1">
              <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                placeholder="Search rows..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-8 pr-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-emerald-500"
              />
            </div>
          )}

          {isEditing ? (
            <>
              <button
                onClick={handleSave}
                disabled={loading || syncing}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg transition-colors shadow-sm disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                Save Changes
              </button>
              <button
                onClick={handleCancel}
                disabled={loading || syncing}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 text-xs font-semibold rounded-lg transition-colors shadow-sm disabled:opacity-50"
              >
                <X className="w-3.5 h-3.5" />
                Cancel
              </button>
            </>
          ) : (
            <>
              <button
                onClick={() => setIsEditing(true)}
                disabled={loading || syncing || !data}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-lg transition-colors shadow-sm disabled:opacity-50"
              >
                <Edit3 className="w-3.5 h-3.5" />
                Edit Table
              </button>

              <div className="relative">
                <button
                  onClick={() => setDownloadOpen(!downloadOpen)}
                  disabled={loading || syncing || !data}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-800 hover:bg-slate-900 text-white text-xs font-semibold rounded-lg transition-colors shadow-sm disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download
                </button>
                {downloadOpen && (
                  <>
                    <div className="fixed inset-0 z-20" onClick={() => setDownloadOpen(false)} />
                    <div className="absolute right-0 mt-1 w-44 bg-white border border-slate-200 rounded-lg shadow-lg py-1 z-30 animate-in fade-in slide-in-from-top-1 duration-100">
                      <button
                        onClick={() => {
                          setDownloadOpen(false);
                          handleExportPDF();
                        }}
                        className="flex items-center gap-2 w-full px-4 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors"
                      >
                        <FileText className="w-3.5 h-3.5 text-rose-500" />
                        Export as PDF
                      </button>
                      <button
                        onClick={() => {
                          setDownloadOpen(false);
                          handleExportExcel();
                        }}
                        className="flex items-center gap-2 w-full px-4 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors"
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                        Export as Excel
                      </button>
                    </div>
                  </>
                )}
              </div>

              <button
                onClick={() => loadExcelData(false, true)}
                disabled={loading || syncing}
                title="Reset to local Excel source"
                className="flex items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-semibold rounded-lg transition-colors shadow-sm disabled:opacity-50"
              >
                <Undo className="w-3.5 h-3.5" />
                Reset Original
              </button>

              <button
                onClick={handleSyncToSupabase}
                disabled={loading || syncing || !data}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg transition-colors shadow-sm disabled:opacity-50"
              >
                <Database className="w-3.5 h-3.5" />
                {syncing ? 'Syncing...' : 'Sync to Supabase'}
              </button>
            </>
          )}
        </div>
      </div>

      {/* Sync Status Banner */}
      {data && (
        <div className="bg-white border-b border-slate-200 px-6 py-2.5 flex items-center justify-between shrink-0 text-xs">
          <div className="flex items-center gap-2 text-slate-600">
            <Info className="w-4 h-4 text-blue-500" />
            <span>Excel contains <strong>{rows.length}</strong> rows.</span>
            <span className="text-slate-300">|</span>
            <span className="flex items-center gap-1">
              <Database className="w-3.5 h-3.5 text-slate-400" />
              Supabase table has <strong>{data.syncedDataCount}</strong> rows.
            </span>
            {isEditing && <span className="text-amber-600 font-bold ml-2 animate-pulse">• EDIT MODE ACTIVE</span>}
          </div>
          <div>
            {data.syncedDataCount === rows.length ? (
              <span className="flex items-center gap-1 text-emerald-600 font-semibold bg-emerald-50 px-2 py-0.5 rounded-full">
                <CheckCircle className="w-3 h-3" /> Fully Synced
              </span>
            ) : (
              <span className="flex items-center gap-1 text-amber-600 font-semibold bg-amber-50 px-2 py-0.5 rounded-full">
                <AlertTriangle className="w-3 h-3" /> Out of Sync
              </span>
            )}
          </div>
        </div>
      )}

      {/* Table Data Render */}
      <div className="flex-1 overflow-auto p-6">
        {loading ? (
          <div className="h-full flex items-center justify-center flex-col gap-3">
            <RefreshCw className="w-8 h-8 text-slate-400 animate-spin" />
            <p className="text-sm text-slate-500 font-medium">Processing table actions...</p>
          </div>
        ) : !data ? (
          <div className="h-full flex items-center justify-center flex-col gap-3 text-center p-8 bg-white border border-dashed border-slate-300 rounded-xl">
            <FileSpreadsheet className="w-12 h-12 text-slate-300" />
            <div>
              <p className="text-base font-semibold text-slate-700">Excel data not loaded</p>
            </div>
            <button
              onClick={() => loadExcelData(false, false)}
              className="mt-2 px-4 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-sm font-semibold rounded-lg transition-colors border border-emerald-200 shadow-sm"
            >
              Load Excel File
            </button>
          </div>
        ) : rows.length === 0 ? (
          <div className="h-full flex items-center justify-center flex-col gap-2 text-center bg-white border border-slate-200 rounded-xl p-8">
            <AlertTriangle className="w-8 h-8 text-amber-500" />
            <p className="text-sm font-semibold text-slate-700">Selected sheet has no rows</p>
            <p className="text-xs text-slate-500">Try choosing a different sheet from the dropdown menu.</p>
          </div>
        ) : (
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm flex flex-col max-h-full">
            <div className="flex-1 overflow-auto max-h-[calc(100vh-320px)]">
              <table className="w-full border-collapse text-left text-sm text-slate-600">
                <thead className="bg-slate-50 text-xs font-semibold text-slate-700 uppercase tracking-wider sticky top-0 z-10 border-b border-slate-200">
                  {/* First Header Row: Parent categories (SPECIFIED LOADS, 5 psf, etc.) */}
                  <tr>
                    <th className="px-4 py-2.5 bg-slate-50 border-r border-slate-200 w-12 text-center"></th>
                    {headers.map((h, idx) => (
                      <th 
                        key={idx} 
                        colSpan={h.colspan} 
                        className="px-4 py-2.5 bg-slate-100/80 text-center font-bold text-slate-800 border-r border-b border-slate-200 text-xs whitespace-nowrap"
                      >
                        {h.label}
                      </th>
                    ))}
                    {isEditing && <th className="px-4 py-2.5 bg-slate-100/80 w-12 border-b border-slate-200"></th>}
                  </tr>
                  {/* Second Header Row: Subheaders / deflection limits */}
                  <tr>
                    <th className="px-4 py-2 bg-slate-50 border-r border-slate-200 text-center w-12 font-bold">#</th>
                    {columns.map((col) => (
                      <th 
                        key={col.id} 
                        className="px-4 py-2 bg-slate-50 font-semibold text-slate-600 border-r border-slate-200 whitespace-nowrap text-left text-xs"
                      >
                        {col.subheader || '-'}
                      </th>
                    ))}
                    {isEditing && (
                      <th className="px-4 py-2 bg-slate-50 font-semibold text-slate-600 text-center text-xs w-12">
                        Actions
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {paginatedRows.map((row, idx) => {
                    const rowNumber = (currentPage - 1) * pageSize + idx + 1;
                    return (
                      <tr key={idx} className="hover:bg-slate-50/50 transition-colors">
                        <td className="px-4 py-2.5 text-xs text-slate-400 font-mono text-center border-r border-slate-100">
                          {rowNumber}
                        </td>
                        {columns.map((col) => {
                          const val = row[col.id];
                          return (
                            <td key={col.id} className="px-4 py-2 whitespace-nowrap text-slate-800 border-r border-slate-100 last:border-r-0">
                              {isEditing ? (
                                <input
                                  type="text"
                                  value={val === null || val === undefined ? '' : String(val)}
                                  onChange={(e) => handleCellChange(rowNumber - 1, col.id, e.target.value)}
                                  className="bg-white border border-slate-300 rounded px-1.5 py-0.5 text-xs text-slate-800 focus:ring-1 focus:ring-emerald-500 focus:outline-none w-24"
                                />
                              ) : val === null || val === undefined ? (
                                <span className="text-slate-300">-</span>
                              ) : typeof val === 'number' ? (
                                <span className="font-mono">{val.toLocaleString(undefined, { maximumFractionDigits: 4 })}</span>
                              ) : (
                                String(val)
                              )}
                            </td>
                          );
                        })}
                        {isEditing && (
                          <td className="px-4 py-2 text-center border-l border-slate-100 w-12">
                            <button
                              onClick={() => deleteRow(rowNumber - 1)}
                              title="Delete Row"
                              className="p-1 hover:bg-rose-50 border border-rose-200 text-rose-500 rounded"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Pagination Controls */}
            {totalPages > 1 && (
              <div className="bg-slate-50 border-t border-slate-200 px-6 py-3 flex items-center justify-between shrink-0">
                <span className="text-xs text-slate-500">
                  Showing <strong>{(currentPage - 1) * pageSize + 1}</strong> to <strong>{Math.min(currentPage * pageSize, filteredRows.length)}</strong> of <strong>{filteredRows.length}</strong> entries
                </span>
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => setCurrentPage((p) => Math.max(p - 1, 1))}
                    disabled={currentPage === 1}
                    className="p-1 border border-slate-200 bg-white hover:bg-slate-50 rounded text-slate-600 disabled:opacity-50"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <span className="text-xs font-semibold text-slate-700 px-2">
                    Page {currentPage} of {totalPages}
                  </span>
                  <button
                    onClick={() => setCurrentPage((p) => Math.min(p + 1, totalPages))}
                    disabled={currentPage === totalPages}
                    className="p-1 border border-slate-200 bg-white hover:bg-slate-50 rounded text-slate-600 disabled:opacity-50"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            {/* Edit Mode Add Row controls */}
            {isEditing && (
              <div className="bg-slate-50 border-t border-slate-200 px-6 py-3 flex items-center justify-center shrink-0">
                <button
                  onClick={addRow}
                  className="flex items-center gap-1 px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-semibold hover:bg-slate-100 text-slate-700 shadow-sm"
                >
                  <Plus className="w-3.5 h-3.5 text-emerald-600" />
                  Add Table Row
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
