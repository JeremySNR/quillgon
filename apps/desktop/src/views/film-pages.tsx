import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, FileText, Maximize2, Minimize2 } from 'lucide-react';
import type { ScriptLayout, ScriptLine } from '@quillgon/core/screenplay';
import { Button, Empty, Working } from '../components/ui';
import { useApp } from '../lib/app';
import { downloadScript, get } from '../lib/api';
import { cx } from '../lib/util';

type Format = Parameters<typeof downloadScript>[0];

export function ScriptExports() {
  const { project, fail, toast } = useApp();
  const [format, setFormat] = useState<Format>('pdf');
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    try {
      if (!window.quillgon) {
        await downloadScript(format, project!.book.title);
        return;
      }
      const { file } = await get<{ file: string }>('/export?format=' + format);
      toast({ kind: 'success', message: 'Screenplay exported', detail: file,
        action: window.quillgon.reveal ? { label: 'Show file', run: () => window.quillgon?.reveal?.(file) } : undefined });
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="film-exports">
      <select className="select" aria-label="Export format" value={format} onChange={(e) => setFormat(e.target.value as Format)}>
        <option value="pdf">PDF</option>
        <option value="fdx">Final Draft (.fdx)</option>
        <option value="fountain">Fountain</option>
      </select>
      <Button disabled={saving} icon={<Download />} onClick={() => save().catch(fail('Could not export script'))}>Export</Button>
    </div>
  );
}

/** Each line is already wrapped and positioned by the PDF typesetter. */
export function ScriptSheet({ lines, number, edit }: { lines: ScriptLine[]; number: number; edit?: (id: string) => void }) {
  return (
    <div className="film-sheet">
      <article aria-label={'Script page ' + number} className="film-paper">
        {number > 1 && <span className="film-pagenum">{number}.</span>}
        {lines.map(({ text, kind, scene, col, row }) => {
          const style = { left: (108 + 7.2 * col) / 612 * 100 + '%', top: (72 + 12 * row) / 792 * 100 + '%' };
          return edit && kind === 'heading'
            ? <button key={row} style={style} className="film-line" title="Edit this scene" onClick={() => edit(scene)}>{text}</button>
            : <span key={row} style={style} className="film-line" data-kind={kind}>{text}</span>;
        })}
      </article>
    </div>
  );
}

export function FilmPages({ start }: { start: number }) {
  const { project, go, fail } = useApp();
  const p = project!;
  const film = p.film!;
  const [layout, setLayout] = useState<ScriptLayout>();
  const [at, setAt] = useState(start);
  const [wide, setWide] = useState(false);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!film.pages) return;
    let active = true;
    setError(false);
    get<ScriptLayout>('/film/pages').then((proof) => {
      if (active) setLayout(proof);
    }, (e) => {
      if (active) {
        setError(true);
        fail('Could not load pages')(e);
      }
    });
    return () => { active = false; };
  }, [p.scenes, retry, film.pages, fail]);
  const count = layout?.pages.length ?? 0;
  const number = Math.max(1, Math.min(at, count));
  const turn = (page: number) => setAt(Math.max(1, Math.min(page, count)));
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement)?.closest('input, textarea, select, [role="dialog"]')) return;
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        setAt(Math.max(1, Math.min(count, number + (e.key === 'ArrowRight' ? 1 : -1))));
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [number, count]);
  if (!film.pages) return (
    <Empty icon={<FileText />} title="Your first page" actions={<Button variant="primary" onClick={() => go(p.scenes.length ? 'build' : 'dashboard')}>{p.scenes.length ? 'Open scene plan' : 'Open film desk'}</Button>}>
      Draft a scene or import a script. The pages here follow the same layout as your PDF.
    </Empty>
  );
  if (error) return <Button onClick={() => setRetry((n) => n + 1)}>Reload script</Button>;
  if (!layout || !count) return <Working fallback="Laying out your script…" />;
  const lines = layout.pages[number - 1];
  const ids = [...new Set(lines.map((line) => line.scene))];
  return (
    <div className={cx('film-proof', wide && 'film-wide')}>
      <div className="film-toolbar">
        <div className="row">
          <Button size="sm" iconOnly icon={<ChevronLeft />} tip="Previous page" disabled={number <= 1} onClick={() => turn(number - 1)} />
          <select className="select" aria-label="Script page" value={number} onChange={(e) => turn(+e.target.value)}>
            {layout.pages.map((_, i) => <option value={i + 1} key={i}>Page {i + 1} of {count}</option>)}
          </select>
          <Button size="sm" iconOnly icon={<ChevronRight />} tip="Next page" disabled={number === count} onClick={() => turn(number + 1)} />
          <Button size="sm" variant="ghost" iconOnly icon={wide ? <Minimize2 /> : <Maximize2 />} tip={wide ? 'Fit page' : 'Fit width'} onClick={() => setWide(!wide)} />
        </div>
        <ScriptExports />
      </div>
      <div className="film-paper-stage">
        <ScriptSheet lines={lines} number={number} edit={(id) => go('scene', id)} />
      </div>
      <div className="film-toolbar film-foot">
        <span>{count} of {film.target} pages · {film.missing ? film.missing + ' scenes to write' : 'Title page excluded'}</span>
        <div className="row">{ids.map((id) => <Button size="sm" key={id} onClick={() => go('scene', id)}>Edit scene {p.scenes.findIndex((s) => s.id === id) + 1}</Button>)}</div>
      </div>
    </div>
  );
}
