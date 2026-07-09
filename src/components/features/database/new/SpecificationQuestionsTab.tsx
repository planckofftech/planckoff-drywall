'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  FileText,
  RefreshCw,
  Search,
  AlertTriangle,
  Edit3,
  Save,
  X,
  Download,
  Plus,
  Trash2,
  ArrowUp,
  ArrowDown,
  Undo
} from 'lucide-react';
import { useToast } from '@/components/ui/Toast';
import { jsPDF } from 'jspdf';
import autoTable, { type HookData } from 'jspdf-autotable';

interface SpecificationQuestionsTabProps {
  isActive: boolean;
}

interface DocxParagraph {
  type: 'paragraph';
  text: string;
  isHeading?: boolean;
  headingLevel?: number;
}

interface DocxTable {
  type: 'table';
  headers: string[];
  rows: string[][];
}

type DocxElement = DocxParagraph | DocxTable;

function getErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

export function SpecificationQuestionsTab({ isActive }: SpecificationQuestionsTabProps) {
  const toast = useToast();
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [downloadOpen, setDownloadOpen] = useState(false);
  const [data, setData] = useState<{
    filePath: string;
    elements: DocxElement[];
  } | null>(null);

  const [elements, setElements] = useState<DocxElement[]>([]);
  const [searchQuery, setSearchQuery] = useState('');

  // Fetch the specification data (saved edits if present, else the original
  // DOCX from Supabase Storage) or load from local cache.
  const loadDocxData = async (forceReset = false) => {
    if (!forceReset) {
      const cached = localStorage.getItem('spec_questions_data');
      if (cached) {
        try {
          const parsed = JSON.parse(cached);
          if (parsed && parsed.elements) {
            setData(parsed);
            setElements(parsed.elements);
            toast.success('Loaded saved draft from browser storage.');
            return;
          }
        } catch (e) {
          console.error('Failed to parse cached draft:', e);
        }
      }
    }

    setLoading(true);
    try {
      const endpoint = forceReset
        ? '/api/specification-questions?source=docx'
        : '/api/specification-questions';
      const response = await fetch(endpoint);
      if (!response.ok) {
        throw new Error(await response.text() || 'Failed to fetch specification questions');
      }
      const json = await response.json();
      if (json.success && json.data) {
        setData(json.data);
        setElements(json.data.elements);
        localStorage.setItem('spec_questions_data', JSON.stringify(json.data));
        if (!forceReset) {
          toast.success('Successfully loaded Specification Question Bank!');
        } else {
          toast.success('Reset document to original file content!');
        }
      }
    } catch (error: unknown) {
      console.error(error);
      toast.error(getErrorMessage(error, 'Error loading the Specification Question Bank.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isActive) {
      loadDocxData(false);
    }
  }, [isActive]);

  // Persist edits to Supabase (spec_question_bank), then refresh local cache
  const handleSave = async () => {
    if (!data) return;
    setSaving(true);
    try {
      const response = await fetch('/api/specification-questions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ elements }),
      });
      const json = await response.json();
      if (!response.ok || !json.success) {
        throw new Error(json.error || 'Failed to save changes');
      }

      const updated = { ...data, elements };
      setData(updated);
      localStorage.setItem('spec_questions_data', JSON.stringify(updated));
      setIsEditing(false);
      toast.success('Changes saved to Supabase successfully!');
    } catch (error: unknown) {
      console.error(error);
      toast.error(getErrorMessage(error, 'Failed to save changes to Supabase.'));
    } finally {
      setSaving(false);
    }
  };

  // Cancel edit mode
  const handleCancel = () => {
    if (data) {
      setElements(data.elements);
    }
    setIsEditing(false);
    toast.info('Discarded unsaved changes.');
  };

  // Search text highlighter
  const highlightText = (text: string, search: string) => {
    if (!search.trim()) return text;

    const escapedSearch = search.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&');
    const regex = new RegExp(`(${escapedSearch})`, 'gi');
    const parts = text.split(regex);

    return (
      <>
        {parts.map((part, i) =>
          part.toLowerCase() === search.toLowerCase() ? (
            <mark key={i} className="bg-amber-100 text-amber-900 font-medium px-0.5 rounded">
              {part}
            </mark>
          ) : (
            part
          )
        )}
      </>
    );
  };

  // Edit element handlers
  const handleTextChange = (index: number, newText: string) => {
    setElements((prev) =>
      prev.map((el, idx) => (idx === index ? { ...el, text: newText } as DocxParagraph : el))
    );
  };

  const handleHeaderCellChange = (elementIdx: number, headerIdx: number, newVal: string) => {
    setElements((prev) =>
      prev.map((el, idx) => {
        if (idx !== elementIdx || el.type !== 'table') return el;
        const newHeaders = [...el.headers];
        newHeaders[headerIdx] = newVal;
        return { ...el, headers: newHeaders };
      })
    );
  };

  const handleBodyCellChange = (elementIdx: number, rowIdx: number, colIdx: number, newVal: string) => {
    setElements((prev) =>
      prev.map((el, idx) => {
        if (idx !== elementIdx || el.type !== 'table') return el;
        const newRows = el.rows.map((row, rIdx) =>
          rIdx === rowIdx
            ? row.map((cell, cIdx) => (cIdx === colIdx ? newVal : cell))
            : row
        );
        return { ...el, rows: newRows };
      })
    );
  };

  // Element controls
  const addParagraph = (isHeading = false, level = 1) => {
    const newEl: DocxParagraph = {
      type: 'paragraph',
      text: isHeading ? 'New Heading' : 'New Paragraph content...',
      isHeading,
      headingLevel: isHeading ? level : undefined,
    };
    setElements((prev) => [...prev, newEl]);
    toast.success(isHeading ? 'Added heading element' : 'Added paragraph element');
  };

  const addTable = () => {
    const newEl: DocxTable = {
      type: 'table',
      headers: ['Topic', 'Pin-point Question'],
      rows: [
        ['New topic', 'New pin-point question...'],
      ],
    };
    setElements((prev) => [...prev, newEl]);
    toast.success('Added empty table element');
  };

  const addTableRow = (elementIdx: number) => {
    setElements((prev) =>
      prev.map((el, idx) => {
        if (idx !== elementIdx || el.type !== 'table') return el;
        const colCount = el.headers.length;
        const newRow = Array(colCount).fill('New Cell Data');
        return { ...el, rows: [...el.rows, newRow] };
      })
    );
  };

  const addTableColumn = (elementIdx: number) => {
    setElements((prev) =>
      prev.map((el, idx) => {
        if (idx !== elementIdx || el.type !== 'table') return el;
        const newHeaders = [...el.headers, `Header ${el.headers.length + 1}`];
        const newRows = el.rows.map(row => [...row, 'New Cell']);
        return { ...el, headers: newHeaders, rows: newRows };
      })
    );
  };

  const deleteElement = (index: number) => {
    setElements((prev) => prev.filter((_, idx) => idx !== index));
    toast.info('Removed element from list');
  };

  const deleteTableRow = (elementIdx: number, rowIdx: number) => {
    setElements((prev) =>
      prev.map((el, idx) => {
        if (idx !== elementIdx || el.type !== 'table') return el;
        return { ...el, rows: el.rows.filter((_, rIdx) => rIdx !== rowIdx) };
      })
    );
  };

  const deleteTableColumn = (elementIdx: number, colIdx: number) => {
    setElements((prev) =>
      prev.map((el, idx) => {
        if (idx !== elementIdx || el.type !== 'table') return el;
        if (el.headers.length <= 1) return el; // prevent completely empty columns
        return {
          ...el,
          headers: el.headers.filter((_, cIdx) => cIdx !== colIdx),
          rows: el.rows.map(row => row.filter((_, cIdx) => cIdx !== colIdx))
        };
      })
    );
  };

  const moveElement = (index: number, direction: 'up' | 'down') => {
    setElements((prev) => {
      const nextElements = [...prev];
      const targetIdx = direction === 'up' ? index - 1 : index + 1;
      if (targetIdx < 0 || targetIdx >= nextElements.length) return prev;
      const temp = nextElements[index];
      nextElements[index] = nextElements[targetIdx];
      nextElements[targetIdx] = temp;
      return nextElements;
    });
  };

  // Export elements to PDF file
  const handleExportPDF = () => {
    if (elements.length === 0) return;

    setLoading(true);
    try {
      const doc = new jsPDF({
        orientation: 'portrait',
        unit: 'mm',
        format: 'a4',
      });

      const pageWidth = doc.internal.pageSize.getWidth();
      const pageHeight = doc.internal.pageSize.getHeight();
      const margin = 20;
      const contentWidth = pageWidth - 2 * margin;

      let yOffset = margin;

      // Title
      doc.setFont('Helvetica', 'bold');
      doc.setFontSize(18);
      doc.text('Specification Question Bank', margin, yOffset);
      yOffset += 8;

      // Subtitle
      doc.setFont('Helvetica', 'normal');
      doc.setFontSize(9);
      doc.setTextColor(120, 120, 120);
      doc.text(`Exported from Planckoff Estimator on ${new Date().toLocaleDateString()}`, margin, yOffset);
      yOffset += 12;

      // Draw horizontal separator
      doc.setDrawColor(226, 232, 240); // slate-200
      doc.line(margin, yOffset, pageWidth - margin, yOffset);
      yOffset += 10;

      // Reset text color to Slate 800
      doc.setTextColor(30, 41, 59);

      elements.forEach((el) => {
        // Page break checker
        if (yOffset > pageHeight - margin - 20) {
          doc.addPage();
          yOffset = margin;
        }

        if (el.type === 'paragraph') {
          if (el.isHeading) {
            doc.setFont('Helvetica', 'bold');
            if (el.headingLevel === 1) {
              doc.setFontSize(14);
              yOffset += 6;
              doc.text(el.text, margin, yOffset);
              yOffset += 8;
            } else {
              doc.setFontSize(12);
              yOffset += 4;
              doc.text(el.text, margin, yOffset);
              yOffset += 6;
            }
          } else {
            doc.setFont('Helvetica', 'normal');
            doc.setFontSize(10);

            // Wrap text to fit page
            const lines = doc.splitTextToSize(el.text, contentWidth);
            lines.forEach((line: string) => {
              if (yOffset > pageHeight - margin - 10) {
                doc.addPage();
                yOffset = margin;
              }
              doc.text(line, margin, yOffset);
              yOffset += 5;
            });
            yOffset += 4;
          }
        } else if (el.type === 'table') {
          if (yOffset > pageHeight - margin - 35) {
            doc.addPage();
            yOffset = margin;
          }

          autoTable(doc, {
            startY: yOffset,
            head: [el.headers],
            body: el.rows,
            margin: { left: margin, right: margin },
            styles: { fontSize: 8, font: 'Helvetica' },
            headStyles: { fillColor: [51, 65, 85], textColor: [255, 255, 255] },
            theme: 'striped',
            didDrawPage: (data: HookData) => {
              yOffset = (data.cursor?.y ?? yOffset) + 8;
            }
          });
        }
      });

      const pdfUrl = doc.output('bloburl');
      window.open(pdfUrl, '_blank');
      doc.save('Specification_Question_Bank.pdf');
      toast.success('Successfully exported Question Bank PDF!');
    } catch (e: unknown) {
      console.error(e);
      toast.error('Failed to export PDF.');
    } finally {
      setLoading(false);
    }
  };

  // Export elements to plain text file
  const handleExportTXT = () => {
    if (elements.length === 0) return;
    try {
      let txtContent = 'SPECIFICATION QUESTION BANK\n';
      txtContent += `Exported on ${new Date().toLocaleDateString()}\n\n`;

      elements.forEach(el => {
        if (el.type === 'paragraph') {
          if (el.isHeading) {
            txtContent += `\n${el.text.toUpperCase()}\n${'='.repeat(el.text.length)}\n`;
          } else {
            txtContent += `${el.text}\n\n`;
          }
        } else if (el.type === 'table') {
          txtContent += `[Table: ${el.headers.join(' | ')}]\n`;
          el.rows.forEach(row => {
            txtContent += ` - ${row.join(' | ')}\n`;
          });
          txtContent += '\n';
        }
      });

      const blob = new Blob([txtContent], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'Specification_Question_Bank.txt';
      link.click();
      URL.revokeObjectURL(url);
      toast.success('Successfully exported Text file!');
    } catch (e: unknown) {
      console.error(e);
      toast.error('Failed to export Text.');
    }
  };

  // Filter elements based on search query
  const filteredElements = useMemo(() => {
    if (!searchQuery.trim()) return elements;

    const query = searchQuery.toLowerCase();
    return elements.filter((el) => {
      if (el.type === 'paragraph') {
        return el.text.toLowerCase().includes(query);
      } else if (el.type === 'table') {
        const inHeaders = el.headers.some(h => h.toLowerCase().includes(query));
        const inRows = el.rows.some(row => row.some(cell => cell.toLowerCase().includes(query)));
        return inHeaders || inRows;
      }
      return false;
    });
  }, [elements, searchQuery]);

  if (!isActive) return null;

  return (
    <div className="flex flex-col h-full bg-slate-50 overflow-hidden">
      {/* Header bar */}
      <div className="bg-white border-b border-slate-200 px-6 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4 shrink-0">
        <div>
          <div className="flex items-center gap-2">
            <div className="p-2 bg-blue-50 text-blue-600 rounded-lg">
              <FileText className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-slate-900">Specification Question Bank</h2>
            </div>
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex items-center gap-2">
          {/* Search bar (only show in preview mode) */}
          {!isEditing && (
            <div className="relative w-64 mr-2">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                type="text"
                placeholder="Search content..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-9 pr-4 py-1.5 bg-white border border-slate-300 rounded-lg text-sm placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-blue-500 focus:border-transparent"
              />
            </div>
          )}

          {isEditing ? (
            <>
              <button
                onClick={handleSave}
                disabled={loading || saving}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg transition-colors shadow-sm disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                {saving ? 'Saving...' : 'Save Changes'}
              </button>
              <button
                onClick={handleCancel}
                disabled={loading || saving}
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
                disabled={loading || elements.length === 0}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-lg transition-colors shadow-sm disabled:opacity-50"
              >
                <Edit3 className="w-3.5 h-3.5" />
                Edit Document
              </button>

              <div className="relative">
                <button
                  onClick={() => setDownloadOpen(!downloadOpen)}
                  disabled={loading || elements.length === 0}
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
                          handleExportTXT();
                        }}
                        className="flex items-center gap-2 w-full px-4 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors"
                      >
                        <FileText className="w-3.5 h-3.5 text-blue-500" />
                        Export as Text
                      </button>
                    </div>
                  </>
                )}
              </div>

              <button
                onClick={() => loadDocxData(true)}
                disabled={loading}
                title="Reset to the original document in Supabase Storage"
                className="flex items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-semibold rounded-lg transition-colors shadow-sm disabled:opacity-50"
              >
                <Undo className="w-3.5 h-3.5" />
                Reset Original
              </button>
            </>
          )}
        </div>
      </div>

      {/* Main document viewer */}
      <div className="flex-1 overflow-auto p-6">
        {loading ? (
          <div className="h-96 flex items-center justify-center flex-col gap-3">
            <RefreshCw className="w-8 h-8 text-slate-400 animate-spin" />
            <p className="text-sm text-slate-500 font-medium animate-pulse">Processing document actions...</p>
          </div>
        ) : elements.length === 0 ? (
          <div className="h-96 w-full flex items-center justify-center flex-col gap-3 text-center bg-white border border-dashed border-slate-300 rounded-xl p-8 shadow-sm">
            <FileText className="w-12 h-12 text-slate-300" />
            <div>
              <p className="text-base font-semibold text-slate-700">Question Bank not loaded</p>
            </div>
            <button
              onClick={() => loadDocxData(false)}
              className="mt-2 px-4 py-2 bg-blue-50 hover:bg-blue-100 text-blue-700 text-sm font-semibold rounded-lg transition-colors border border-blue-200 shadow-sm"
            >
              Load Document
            </button>
          </div>
        ) : filteredElements.length === 0 ? (
          <div className="h-96 w-full flex items-center justify-center flex-col gap-2 text-center bg-white border border-slate-200 rounded-xl p-8 shadow-sm">
            <AlertTriangle className="w-8 h-8 text-amber-500" />
            <p className="text-sm font-semibold text-slate-700">No matching search results</p>
            <p className="text-xs text-slate-500">Try adjusting your search keywords.</p>
          </div>
        ) : (
          /* Styled "paper sheet" document container — full width of the content area */
          <div className="w-full bg-white border border-slate-200 rounded-xl shadow-md p-8 md:p-12 min-h-full overflow-x-auto font-sans leading-relaxed text-slate-800 relative">

            {/* Subtle header watermark */}
            <div className="absolute top-4 right-6 text-[10px] text-slate-400 font-mono tracking-widest uppercase flex items-center gap-1.5 select-none pointer-events-none">
              <FileText className="w-3 h-3" /> Planckoff Spec Viewer {isEditing && <span className="text-amber-600 font-bold ml-1">• EDIT MODE</span>}
            </div>

            <div className="space-y-6">
              {filteredElements.map((el, index) => {
                const globalIndex = elements.indexOf(el);

                return (
                  <div key={index} className={`group relative ${isEditing ? 'p-3 border border-slate-200 border-dashed rounded-lg bg-slate-50/50 hover:bg-slate-50' : ''}`}>

                    {/* Element Control Overlay in Edit Mode */}
                    {isEditing && (
                      <div className="absolute top-2 right-2 flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity z-10">
                        <button
                          onClick={() => moveElement(globalIndex, 'up')}
                          disabled={globalIndex === 0}
                          title="Move Up"
                          className="p-1 bg-white border border-slate-200 rounded hover:bg-slate-50 text-slate-600 disabled:opacity-30"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => moveElement(globalIndex, 'down')}
                          disabled={globalIndex === elements.length - 1}
                          title="Move Down"
                          className="p-1 bg-white border border-slate-200 rounded hover:bg-slate-50 text-slate-600 disabled:opacity-30"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => deleteElement(globalIndex)}
                          title="Delete Element"
                          className="p-1 bg-white border border-rose-200 rounded hover:bg-rose-50 text-rose-600"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}

                    {/* Rendering logic based on element type */}
                    {el.type === 'paragraph' ? (
                      isEditing ? (
                        <div className="flex flex-col gap-1.5 pr-16">
                          <label className="text-[10px] uppercase font-bold tracking-wider text-slate-400">
                            {el.isHeading ? `Heading (Level ${el.headingLevel})` : 'Paragraph Body'}
                          </label>
                          <textarea
                            value={el.text}
                            onChange={(e) => handleTextChange(globalIndex, e.target.value)}
                            rows={Math.max(2, Math.ceil(el.text.length / 80))}
                            className={`w-full bg-white border border-slate-300 rounded px-3 py-1.5 focus:outline-none focus:ring-1 focus:ring-blue-500 text-sm leading-relaxed text-slate-800 ${
                              el.isHeading ? 'font-bold' : ''
                            }`}
                          />
                        </div>
                      ) : el.isHeading ? (
                        <h3 className={
                          el.headingLevel === 1
                            ? 'text-2xl font-bold text-slate-900 border-b border-slate-200 pb-2 mt-8 mb-4'
                            : el.headingLevel === 2
                            ? 'text-xl font-bold text-slate-800 mt-6 mb-3'
                            : 'text-lg font-semibold text-slate-800 mt-4 mb-2'
                        }>
                          {highlightText(el.text, searchQuery)}
                        </h3>
                      ) : (
                        <p className="text-sm text-slate-600 text-justify">
                          {highlightText(el.text, searchQuery)}
                        </p>
                      )
                    ) : el.type === 'table' ? (
                      <div className="my-6 border border-slate-200 rounded-lg overflow-x-auto shadow-sm bg-white">
                        {isEditing && (
                          <div className="p-2 border-b border-slate-200 flex items-center justify-between bg-slate-50 text-[10px] text-slate-400 font-bold tracking-wider">
                            <span>TABLE ELEMENT</span>
                            <div className="flex items-center gap-2">
                              <button
                                onClick={() => addTableRow(globalIndex)}
                                className="px-2 py-0.5 border border-slate-200 rounded bg-white hover:bg-slate-100 text-blue-600"
                              >
                                Add Row
                              </button>
                              <button
                                onClick={() => addTableColumn(globalIndex)}
                                className="px-2 py-0.5 border border-slate-200 rounded bg-white hover:bg-slate-100 text-blue-600"
                              >
                                Add Column
                              </button>
                            </div>
                          </div>
                        )}
                        <table className="w-full text-left text-xs border-collapse">
                          <thead>
                            <tr className="bg-slate-50 border-b border-slate-200">
                              {el.headers.map((h, i) => (
                                <th key={i} className="px-4 py-3 font-semibold text-slate-700 uppercase tracking-wider border-r border-slate-200 last:border-0 relative group/th whitespace-nowrap">
                                  {isEditing ? (
                                    <div className="flex items-center gap-1.5">
                                      <input
                                        type="text"
                                        value={h}
                                        onChange={(e) => handleHeaderCellChange(globalIndex, i, e.target.value)}
                                        className="bg-white border border-slate-300 rounded px-1.5 py-0.5 text-xs text-slate-800 font-medium focus:ring-1 focus:ring-blue-500 focus:outline-none w-28"
                                      />
                                      {el.headers.length > 1 && (
                                        <button
                                          onClick={() => deleteTableColumn(globalIndex, i)}
                                          title="Delete Column"
                                          className="p-0.5 hover:bg-rose-50 text-rose-500 rounded border border-transparent hover:border-rose-200 opacity-0 group-hover/th:opacity-100 transition-opacity"
                                        >
                                          <X className="w-3 h-3" />
                                        </button>
                                      )}
                                    </div>
                                  ) : (
                                    highlightText(h, searchQuery)
                                  )}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200 bg-white">
                            {el.rows.map((row, rIdx) => (
                              <tr key={rIdx} className="hover:bg-slate-50/40 transition-colors group/tr">
                                {row.map((cell, cIdx) => (
                                  <td key={cIdx} className="px-4 py-2.5 text-slate-600 border-r border-slate-200 last:border-0 vertical-align-top relative">
                                    {isEditing ? (
                                      <div className="flex items-center gap-2">
                                        <textarea
                                          value={cell}
                                          onChange={(e) => handleBodyCellChange(globalIndex, rIdx, cIdx, e.target.value)}
                                          rows={Math.max(1, Math.ceil(cell.length / 30))}
                                          className="bg-white border border-slate-300 rounded px-2 py-1 text-xs text-slate-800 focus:ring-1 focus:ring-blue-500 focus:outline-none w-full resize-none"
                                        />
                                        {cIdx === row.length - 1 && (
                                          <button
                                            onClick={() => deleteTableRow(globalIndex, rIdx)}
                                            title="Delete Row"
                                            className="p-0.5 hover:bg-rose-50 text-rose-500 rounded border border-transparent hover:border-rose-200 opacity-0 group-hover/tr:opacity-100 transition-opacity absolute right-1 top-3"
                                          >
                                            <Trash2 className="w-3 h-3" />
                                          </button>
                                        )}
                                      </div>
                                    ) : (
                                      highlightText(cell, searchQuery)
                                    )}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>

            {/* Document Editor Bottom Toolbar */}
            {isEditing && (
              <div className="mt-12 pt-6 border-t border-slate-200 flex flex-wrap gap-2 justify-center bg-slate-50 p-4 rounded-xl border border-dashed">
                <button
                  onClick={() => addParagraph(false)}
                  className="flex items-center gap-1 px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-semibold hover:bg-slate-100 text-slate-700"
                >
                  <Plus className="w-3.5 h-3.5 text-blue-600" />
                  Add Paragraph
                </button>
                <button
                  onClick={() => addParagraph(true, 1)}
                  className="flex items-center gap-1 px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-semibold hover:bg-slate-100 text-slate-700"
                >
                  <Plus className="w-3.5 h-3.5 text-blue-600" />
                  Add Heading 1
                </button>
                <button
                  onClick={() => addParagraph(true, 2)}
                  className="flex items-center gap-1 px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-semibold hover:bg-slate-100 text-slate-700"
                >
                  <Plus className="w-3.5 h-3.5 text-blue-600" />
                  Add Heading 2
                </button>
                <button
                  onClick={() => addTable()}
                  className="flex items-center gap-1 px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-semibold hover:bg-slate-100 text-slate-700"
                >
                  <Plus className="w-3.5 h-3.5 text-emerald-600" />
                  Add Table
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
