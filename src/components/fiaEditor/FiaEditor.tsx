import React, { useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMotionValue, type MotionValue } from 'framer-motion';
import { Pause, Play, Redo2, Undo2, Repeat1, LocateFixed, ListMusic } from 'lucide-react';
import type { Line, LyricData } from '../../types';
import { buildTimedWords } from '../../utils/lyrics/estimatedLineTiming';
import Sheet, { SheetButton } from '../shared/Sheet';
import { editTiming, ms, stamp } from './timing';
import { TranslationField } from './TranslationField';
import { OriginalLine } from './OriginalLine';
import { Timeline } from './Timeline';
import './fiaEditor.css';

// Drafts are isolated from the displayed lyrics until the native host accepts a save and apply.
export type SaveStatus = 'saved' | 'applied' | 'cancelled' | 'changed' | 'failed' | 'limit';
type Props = {
    entry: { title: string; lyrics: LyricData };
    active: boolean;
    allowApply: boolean;
    playable: boolean;
    canToggle: boolean;
    playing: boolean;
    clock: MotionValue<number>;
    previewControl?: React.ReactNode;
    error: string;
    save: (lyrics: LyricData, apply: boolean) => Promise<SaveStatus>;
    close: () => void;
    seek: (time: number) => boolean;
    onDirtyChange: (dirty: boolean) => void;
    listenFrom: (time: number) => void;
    toggle: () => void;
};

// Row identities stay stable for undo even when a phrase is dragged past its neighbours.
function buildLocator(lines: Line[]) {
    const ordered = lines.map(({ startTime }, row) => ({ startTime, row })).sort((a, b) => a.startTime - b.startTime);
    return (time: number) => {
        let low = 0;
        let high = ordered.length;
        while (low < high) {
            const mid = Math.floor((low + high) / 2);
            if (ordered[mid].startTime <= time) low = mid + 1;
            else high = mid;
        }
        return ordered[Math.max(0, low - 1)].row;
    };
}

const field = 'block w-full rounded-lg bg-[var(--st-fill)] px-3 py-2 text-base text-[color:var(--st-t1)]';
const icon = 'st-t-fast grid size-8 shrink-0 place-items-center rounded-lg text-[color:var(--st-t2)] transition-colors enabled:hover:bg-[var(--st-fill)] enabled:hover:text-[color:var(--st-t1)] disabled:opacity-30';
const finishInput = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.value = event.currentTarget.defaultValue;
    }
    if (event.key === 'Enter' || event.key === 'Escape') event.currentTarget.blur();
};

export default function FiaEditor({
    entry, active, allowApply, playable, playing, canToggle, clock, previewControl,
    error, save: persist, close, seek, listenFrom, toggle, onDirtyChange,
}: Props) {
    const { t } = useTranslation();
    const [loop, setLoop] = useState(false);
    const [editing, setEditing] = useState(false);
    const [checkpoint, setCheckpoint] = useState(entry.lyrics);
    const [history, setHistory] = useState([entry.lyrics]);
    const [cursor, setCursor] = useState(0);
    const [discard, setDiscard] = useState(false);
    const [saving, setSaving] = useState(false);
    const [status, setStatus] = useState<SaveStatus>();
    const lyrics = history[cursor];
    const [typing, setTyping] = useState(false);
    const dirty = typing || lyrics !== checkpoint;
    // Include uncommitted field edits when the window is closed via the tray or Alt+F4.
    useLayoutEffect(() => { onDirtyChange(dirty); }, [dirty, onDirtyChange]);
    useLayoutEffect(() => () => onDirtyChange(false), [onDirtyChange]);
    const locate = React.useMemo(() => buildLocator(lyrics.lines), [lyrics.lines]);
    const [selectedRow, setRow] = useState(() => locate(clock.get()));
    const [scrubRow, setScrubRow] = useState<number | null>(null);
    const [selectedWord, select] = useState(-1);
    const row = scrubRow ?? selectedRow;
    const textClock = useMotionValue(clock.get());
    const current = useRef<HTMLButtonElement>(null);
    // Line-only FIA files get provisional handles. Keep unedited lines intact on export.
    const timelineLines = React.useMemo(() => lyrics.lines.map(item => (
        item.words.length || item.endTime <= item.startTime ? item : {
            ...item, words: buildTimedWords(item.fullText, item.startTime, item.endTime),
        }
    )), [lyrics.lines]);
    const line = timelineLines[row];
    // A pending whole-line edit can shorten the word list as the user picks a block.
    const word = scrubRow === null && line.words[selectedWord] ? selectedWord : -1;
    const selected = line.words[word] ?? line;
    // Keep row indices stable while editing, but hand playback and exports chronological lines.
    const outputLyrics = React.useMemo(() => ({
        ...lyrics, lines: [...lyrics.lines].sort((a, b) => a.startTime - b.startTime),
    }), [lyrics]);
    const { startTime, endTime } = lyrics.lines[selectedRow];
    const canLoop = playable && startTime >= 0 && endTime > startTime;
    React.useEffect(() => {
        if (loop && (!canLoop || error)) setLoop(false);
    }, [loop, canLoop, error]);
    // A seek acknowledgement may arrive before the next clock sample. Wait for re-entry
    // into this phrase before asking the external player to loop again.
    React.useEffect(() => {
        if (!canLoop || !loop || !playing || error || saving || discard) return;
        let returning = false;
        const check = (time: number) => {
            if (time >= startTime && time < endTime) returning = false;
            else if (!returning) returning = seek(startTime);
        };
        check(clock.get());
        return clock.on('change', check);
    }, [clock, canLoop, loop, playing, startTime, endTime, seek, error, saving, discard]);
    useLayoutEffect(() => {
        current.current?.scrollIntoView({ block: 'nearest', container: 'nearest' } as ScrollIntoViewOptions);
    }, [row]);

    const commit = (next: Line, index = -1, targetRow = row) => {
        if (next === timelineLines[targetRow]) return;
        setStatus(undefined);
        const lines = [...lyrics.lines];
        const original = lines[targetRow];
        lines[targetRow] = index < 0 && !original.words.length && original.fullText === next.fullText
            ? { ...next, words: original.words } : next;
        const updated = { ...lyrics, lines };
        if (index >= 0 && next.words !== original.words && next.fullText === original.fullText) {
            lines[targetRow] = { ...lines[targetRow], estimatedWordTiming: undefined };
            updated.isWordByWord = true;
            if (updated.ttml) updated.ttml = { ...updated.ttml, timingMode: 'Word' };
        }
        const states = [...history.slice(0, cursor + 1), updated].slice(-101);
        setHistory(states);
        setCursor(states.length - 1);
    };
    const choose = (index: number, wordIndex = -1) => {
        if (wordIndex >= 0) setEditing(false);
        setRow(index);
        select(wordIndex);
    };
    // Drag previews must not retarget the loop or overwrite an input being edited.
    const followTime = (time: number) => {
        if (loop || editing || saving || discard || document.activeElement?.matches('input:not([type=range]),.fia-phrases :focus-visible')) return;
        const next = locate(time);
        if (next !== selectedRow) choose(next);
    };
    const previewTime = (time: number | null) => {
        const next = time === null ? null : locate(time);
        if (next !== scrubRow) setScrubRow(next);
    };
    const seekTimeline = (time: number) => {
        choose(locate(time));
        seek(time);
    };
    const restore = (index: number) => {
        setStatus(undefined);
        setCursor(index);
        select(-1);
    };
    // Only one row is a Tab stop. Arrow keys can inspect another phrase without sending a player command.
    const browsePhrases = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
        const last = lyrics.lines.length - 1;
        const next = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? Math.min(index + 1, last)
            : event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? Math.max(0, index - 1)
            : event.key === 'Home' ? 0 : event.key === 'End' ? last : null;
        if (next === null) return;
        event.preventDefault();
        if (next !== index) {
            setLoop(false);
            choose(next);
            (event.currentTarget.parentElement?.children[next] as HTMLElement | undefined)?.focus();
        }
    };
    const save = async (apply: boolean) => {
        if (saving || (apply && (!allowApply || !active))) return;
        setSaving(true);
        setStatus(undefined);
        try {
            const result = await persist(outputLyrics, apply);
            if (result === 'applied') close();
            else {
                if (result === 'saved' || result === 'changed') setCheckpoint(lyrics);
                setStatus(result);
            }
        } catch (cause) {
            console.error('[FiaEditor] Could not save lyrics', cause);
            setStatus('failed');
        } finally {
            setSaving(false);
        }
    };
    const note = discard ? t('fia.discardHint') : saving ? t('fia.saving')
        : status === 'failed' || status === 'limit'
        ? <span role="alert">{t(status === 'limit' ? 'fia.limit' : 'fia.applyFailed')}</span>
        : status === 'changed' ? t('fia.savedChanged')
        : status === 'saved' ? t('fia.saved')
        : !active && allowApply ? t('fia.switched') : allowApply ? t('fia.applyHint') : undefined;
    const timeField = (edge: 'startTime' | 'endTime') => (
        <label className="flex min-w-0 items-center gap-1.5 rounded-lg bg-[var(--st-fill)] px-3 py-1.5 text-xs text-[color:var(--st-t2)]">
            <span className="truncate">{t(edge === 'startTime' ? 'fia.from' : 'fia.to')}</span>
            <input type="number" step={1} min={0} key={ms(selected[edge])} defaultValue={ms(selected[edge])}
                aria-label={t(edge === 'startTime' ? 'fia.start' : 'fia.end')}
                className="w-20 min-w-0 bg-transparent text-right text-sm font-medium tabular-nums text-[color:var(--st-t1)]" onKeyDown={finishInput}
                onBlur={event => {
                    if (event.currentTarget.valueAsNumber === ms(selected[edge])) return;
                    const next = editTiming(line, word, edge, event.currentTarget.valueAsNumber / 1000);
                    event.currentTarget.value = String(ms((next.words[word] ?? next)[edge]));
                    commit(next, word);
                }} />
            <span>ms</span>
        </label>
    );
    return (
        <Sheet
            isOpen size="xl" ponderId="fia-editor" title={t('fia.title')} subtitle={<span className="block truncate" title={entry.title}>{entry.title}</span>}
            closeDisabled={saving}
            titleLead={<ListMusic size={18} />}
            headerActions={<>
                <button className={icon} disabled={saving || discard || !cursor} onClick={() => restore(cursor - 1)} aria-label={t('fia.undo')} title={t('fia.undo')}><Undo2 size={17} /></button>
                <button className={icon} disabled={saving || discard || cursor === history.length - 1} onClick={() => restore(cursor + 1)} aria-label={t('fia.redo')} title={t('fia.redo')}><Redo2 size={17} /></button>
            </>}
            onClose={() => {
                if (discard) setDiscard(false);
                else if (!dirty) close();
                else setDiscard(true);
            }}
            footerNote={note && <span aria-live="polite">{note}</span>}
            footer={discard ? (
                <>
                    <SheetButton key="keep" autoFocus onClick={() => setDiscard(false)}>{t('fia.keep')}</SheetButton>
                    <SheetButton variant="danger" onClick={close}>{t('fia.discard')}</SheetButton>
                </>
            ) : (
                <>
                    <SheetButton variant={allowApply ? undefined : 'primary'} disabled={saving} onClick={() => void save(false)}>{t('fia.download')}</SheetButton>
                    {allowApply && <SheetButton variant="primary" disabled={!active || saving} onClick={() => void save(true)}>{t('fia.apply')}</SheetButton>}
                </>
            )}
        >
            <div inert={saving || discard} onInputCapture={() => setTyping(true)} onBlurCapture={() => setTyping(false)}
                className="fia-workspace mt-2 grid gap-5 sm:grid-cols-[minmax(12rem,1fr)_minmax(0,2fr)]">
                <div className="fia-phrases st-scroll h-32 overflow-y-auto rounded-2xl bg-[var(--st-fill)] p-1.5 sm:h-[310px]">
                    {lyrics.lines.map((item, i) => (
                        <button key={i} ref={i === row ? current : undefined} aria-pressed={i === row}
                            tabIndex={i === row ? 0 : -1} onKeyDown={event => browsePhrases(event, i)} title={item.fullText}
                            onClick={() => { choose(i); seek(item.startTime); }}
                            className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm hover:bg-[var(--st-fill)] aria-pressed:bg-[var(--st-card)] aria-pressed:font-medium aria-pressed:text-[color:var(--st-accent)]">
                            <span className="text-[11px] tabular-nums opacity-65">{stamp(item.startTime)}</span>
                            <span className="truncate">{item.fullText}</span>
                        </button>
                    ))}
                </div>
                <div className="fia-selection flex min-w-0 flex-col items-center justify-between gap-3 py-1">
                    <div className="fia-time-fields flex flex-wrap items-center justify-center gap-2">
                        <button className="rounded-lg px-3 py-2 text-xs hover:bg-[var(--st-fill)] aria-pressed:bg-[var(--st-fill2)]" onClick={() => select(-1)} aria-pressed={word < 0}>{t('fia.line')}</button>
                        {timeField('startTime')}
                        {timeField('endTime')}
                        <button className="rounded-lg bg-[var(--st-fill)] px-3 py-2 text-sm hover:bg-[var(--st-fill2)]"
                            onClick={() => { select(-1); setEditing(!editing); }}>
                            {t(editing ? 'fia.done' : 'fia.edit')}
                        </button>
                    </div>
                    {editing ? (
                        <div className="w-full space-y-2 text-xs text-[color:var(--st-t2)]">
                            <label className="block">
                                {t('fia.text')}
                                <input key={`${row}:${line.fullText}`} className={field} defaultValue={line.fullText} onKeyDown={finishInput}
                                    onBlur={event => {
                                        const fullText = event.currentTarget.value;
                                        if (!fullText.trim() || fullText === line.fullText) {
                                            event.currentTarget.value = line.fullText;
                                            return;
                                        }
                                        select(-1);
                                        commit({ ...line, fullText, wordSegments: undefined, autoWordSegments: undefined, estimatedWordTiming: true, words: buildTimedWords(fullText, line.startTime, line.endTime) });
                                    }} />
                            </label>
                            <label className="block">
                                {t('fia.translation')}
                                <TranslationField key={row} line={line} commit={commit} />
                            </label>
                        </div>
                    ) : (
                        <OriginalLine key={row} line={line} word={word} select={select} clock={textClock} commit={commit} />
                    )}
                    <div className="fia-transport flex w-full flex-wrap items-center justify-center gap-2">
                        {previewControl}
                        <button className="grid size-10 place-items-center rounded-full bg-[var(--st-accent)] text-[color:var(--st-on-accent)] enabled:hover:opacity-90 disabled:opacity-30"
                            disabled={!canToggle} onClick={toggle} aria-label={t(playing ? 'fia.pause' : 'fia.play')}>
                            {playing ? <Pause size={17} /> : <Play size={17} />}
                        </button>
                        <button disabled={!playable} className="rounded-lg bg-[var(--st-fill)] px-3 py-2 text-sm enabled:hover:bg-[var(--st-fill2)] disabled:opacity-40"
                            onClick={() => listenFrom(Math.max(loop ? line.startTime : 0, selected.startTime - 0.4))}>
                            {t('fia.listen')}
                        </button>
                        <button className="flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-2 text-sm enabled:hover:bg-[var(--st-fill)] disabled:opacity-40"
                            disabled={!canLoop} aria-pressed={loop && canLoop} aria-label={t('fia.loop')}
                            title={t('fia.loop')}
                            onClick={() => setLoop(!loop)}>
                            <Repeat1 size={16} /><span className="hidden lg:inline">{t('fia.loop')}</span>
                        </button>
                        <button className={icon} title={t('fia.locate')} aria-label={t('fia.locate')}
                            onClick={() => choose(locate(clock.get()))}><LocateFixed size={17} /></button>
                    </div>
                    {error ? <p className="text-xs text-[color:var(--st-err)]" role="alert">{error}</p>
                        : !playable && !previewControl && active ? <p className="text-xs text-[color:var(--st-t2)]">{t('fia.unavailable')}</p> : null}
                </div>
            </div>
            <div inert={saving || discard} className="contents" onPointerDownCapture={() => {
                // The timeline chooses a block on pointerdown, before the browser would blur the old field.
                const input = document.activeElement;
                if (input instanceof HTMLInputElement && input.closest('.fia-workspace')) input.blur();
            }}>
                <Timeline lines={timelineLines} row={row} choose={choose} word={word} commit={commit}
                    clock={clock} textClock={textClock} playing={playing} seek={seekTimeline}
                    followTime={followTime} previewTime={previewTime} />
            </div>
        </Sheet>
    );
}
