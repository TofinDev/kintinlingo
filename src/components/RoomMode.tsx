import React, { useCallback, useEffect, useMemo, useState } from 'react';
import confetti from 'canvas-confetti';
import { QRCodeCanvas } from 'qrcode.react';
import { CURRICULUM } from '../data/curriculum';
import type { AgeGroup, GradeId, PlayerProfile, VocabWord } from '../types';
import { playTone, speakEnglish } from '../utils/speech';
import { AvatarDisplay } from './AvatarDisplay';
import { WordPicture } from './HoloStage3D';
import {
  ArrowLeft,
  Check,
  Copy,
  Crown,
  Flame,
  LogIn,
  Plus,
  QrCode,
  RefreshCw,
  RotateCcw,
  Star,
  Timer,
  Trophy,
  Users,
  Volume2,
} from 'lucide-react';

export interface RoomPlayer {
  playerId: string;
  name: string;
  avatar: string;
  score: number;
  isFinished: boolean;
}

export interface RoomData {
  code: string;
  roomName: string;
  hostId: string;
  hostName: string;
  gradeId: GradeId;
  status: 'waiting' | 'playing';
  players: RoomPlayer[];
}

interface RoomModeProps {
  currentPlayer: PlayerProfile;
  initialRoomCode: string | null;
  onClearInitialRoomCode: () => void;
  onComplete: (starsEarned: number, learnedIds: string[]) => void;
  onBack: () => void;
}

function shuffle<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function makeRound(words: VocabWord[]) {
  const target = words[Math.floor(Math.random() * words.length)];
  const distractors = shuffle(words.filter((w) => w.id !== target.id)).slice(0, 3);
  return { target, choices: shuffle([target, ...distractors]) };
}

export const RoomMode: React.FC<RoomModeProps> = ({
  currentPlayer,
  initialRoomCode,
  onClearInitialRoomCode,
  onComplete,
  onBack,
}) => {
  const [openRooms, setOpenRooms] = useState<RoomData[]>([]);
  const [loadingRooms, setLoadingRooms] = useState(false);
  const [roomNameInput, setRoomNameInput] = useState(`ห้องของ ${currentPlayer.name}`);
  const [roomGrade, setRoomGrade] = useState<GradeId>(
    currentPlayer.progress.selectedGrade
  );
  const [joinCodeInput, setJoinCodeInput] = useState(initialRoomCode ?? '');
  const [errorMsg, setErrorMsg] = useState('');

  const [activeRoom, setActiveRoom] = useState<RoomData | null>(null);
  const [showQr, setShowQr] = useState(false);
  const [copied, setCopied] = useState(false);

  // Gameplay state inside a room
  const [isPlayingLocal, setIsPlayingLocal] = useState(false);
  const [timeLeft, setTimeLeft] = useState(60);
  const [score, setScore] = useState(0);
  const [combo, setCombo] = useState(0);
  const [correctIds, setCorrectIds] = useState<string[]>([]);
  const [flash, setFlash] = useState<'none' | 'good' | 'bad'>('none');
  const [finished, setFinished] = useState(false);

  const playerPayload = useMemo(
    () => ({
      id: currentPlayer.id,
      name: currentPlayer.name,
      avatar: currentPlayer.progress.avatar || currentPlayer.avatar,
    }),
    [currentPlayer]
  );

  const roomGradeObj = useMemo(
    () =>
      CURRICULUM.find((g) => g.id === (activeRoom?.gradeId ?? roomGrade)) ??
      CURRICULUM[0],
    [activeRoom?.gradeId, roomGrade]
  );
  const ageGroup: AgeGroup = roomGradeObj.ageGroup;
  const words = useMemo(
    () => roomGradeObj.lessons.flatMap((l) => l.words),
    [roomGradeObj]
  );

  const [round, setRound] = useState(() => makeRound(words));

  useEffect(() => {
    setRound(makeRound(words));
  }, [words]);

  const fetchOpenRooms = useCallback(async () => {
    setLoadingRooms(true);
    try {
      const res = await fetch('/api/rooms');
      if (res.ok) {
        const data = (await res.json()) as { ok?: boolean; rooms?: RoomData[] };
        if (data.ok && Array.isArray(data.rooms)) {
          setOpenRooms(data.rooms);
        }
      }
    } catch {
      // ignore offline
    } finally {
      setLoadingRooms(false);
    }
  }, []);

  useEffect(() => {
    void fetchOpenRooms();
  }, [fetchOpenRooms]);

  const handleJoinRoom = useCallback(
    async (codeToJoin: string) => {
      const clean = codeToJoin.trim();
      if (!clean) return;
      setErrorMsg('');

      try {
        await fetch('/api/rooms', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'join',
            code: clean,
            player: playerPayload,
          }),
        });

        const res = await fetch(`/api/rooms?code=${encodeURIComponent(clean)}`);
        if (res.ok) {
          const data = (await res.json()) as { ok?: boolean; room?: RoomData };
          if (data.ok && data.room) {
            setActiveRoom(data.room);
            setIsPlayingLocal(false);
            setFinished(false);
            return;
          }
        }
        setErrorMsg('ไม่พบรหัสห้องนี้ กรุณาตรวจสอบรหัสห้องอีกครั้ง');
      } catch {
        setErrorMsg('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ห้องได้ในขณะนี้');
      }
    },
    [playerPayload]
  );

  // Auto-join if opened via ?room=XXXX
  useEffect(() => {
    if (initialRoomCode) {
      void handleJoinRoom(initialRoomCode);
      onClearInitialRoomCode();
    }
  }, [initialRoomCode, handleJoinRoom, onClearInitialRoomCode]);

  // Poll active room status & scores every 2.5 seconds
  useEffect(() => {
    if (!activeRoom) return;
    const code = activeRoom.code;

    const timer = setInterval(async () => {
      try {
        const res = await fetch(`/api/rooms?code=${encodeURIComponent(code)}`);
        if (!res.ok) return;
        const data = (await res.json()) as { ok?: boolean; room?: RoomData };
        if (data.ok && data.room) {
          setActiveRoom(data.room);
          if (data.room.status === 'playing' && !isPlayingLocal && !finished) {
            setIsPlayingLocal(true);
            setTimeLeft(60);
            setScore(0);
            setCombo(0);
            setCorrectIds([]);
            setRound(makeRound(words));
          }
        }
      } catch {
        // ignore
      }
    }, 2500);

    return () => clearInterval(timer);
  }, [activeRoom, isPlayingLocal, finished, words]);

  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    const newCode = String(Math.floor(1000 + Math.random() * 9000));
    const newRoom: RoomData = {
      code: newCode,
      roomName: roomNameInput.trim() || `ห้องของ ${currentPlayer.name}`,
      hostId: currentPlayer.id,
      hostName: currentPlayer.name,
      gradeId: roomGrade,
      status: 'waiting',
      players: [
        {
          playerId: currentPlayer.id,
          name: currentPlayer.name,
          avatar: playerPayload.avatar,
          score: 0,
          isFinished: false,
        },
      ],
    };

    setActiveRoom(newRoom);
    setIsPlayingLocal(false);
    setFinished(false);

    try {
      await fetch('/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create',
          code: newCode,
          roomName: newRoom.roomName,
          gradeId: roomGrade,
          player: playerPayload,
        }),
      });
    } catch {
      // fallback to local room if offline
    }
  };

  const handleStartGame = async () => {
    if (!activeRoom) return;
    setIsPlayingLocal(true);
    setTimeLeft(60);
    setScore(0);
    setCombo(0);
    setCorrectIds([]);
    setFinished(false);
    setRound(makeRound(words));
    setActiveRoom((prev) => (prev ? { ...prev, status: 'playing' } : prev));

    try {
      await fetch('/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'start', code: activeRoom.code }),
      });
    } catch {
      // ignore
    }
  };

  const syncMyScore = useCallback(
    async (nextScore: number, isDone: boolean) => {
      if (!activeRoom) return;
      setActiveRoom((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          players: prev.players
            .map((p) =>
              p.playerId === currentPlayer.id
                ? { ...p, score: nextScore, isFinished: isDone }
                : p
            )
            .sort((a, b) => b.score - a.score),
        };
      });

      try {
        await fetch('/api/rooms', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'score',
            code: activeRoom.code,
            player: playerPayload,
            score: nextScore,
            isFinished: isDone,
          }),
        });
      } catch {
        // ignore
      }
    },
    [activeRoom, currentPlayer.id, playerPayload]
  );

  // Countdown timer during battle
  useEffect(() => {
    if (!isPlayingLocal || finished) return;
    if (timeLeft <= 0) {
      setFinished(true);
      setIsPlayingLocal(false);
      const stars = score >= 120 ? 3 : score >= 50 ? 2 : 1;
      playTone('complete');
      confetti({ particleCount: 100, spread: 75, origin: { y: 0.6 } });
      void syncMyScore(score, true);
      onComplete(stars, Array.from(new Set(correctIds)));
      return;
    }
    const t = setTimeout(() => setTimeLeft((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [isPlayingLocal, finished, timeLeft, score, correctIds, onComplete, syncMyScore]);

  useEffect(() => {
    if (isPlayingLocal && !finished && round.target) {
      speakEnglish(round.target.word, ageGroup);
    }
  }, [isPlayingLocal, finished, round, ageGroup]);

  const handlePickChoice = (choice: VocabWord) => {
    if (!isPlayingLocal || finished) return;
    if (choice.id === round.target.id) {
      playTone('correct');
      const nextCombo = combo + 1;
      const mult = nextCombo >= 5 ? 3 : nextCombo >= 2 ? 2 : 1;
      const nextScore = score + 10 * mult;
      setCombo(nextCombo);
      setScore(nextScore);
      setCorrectIds((prev) => [...prev, choice.id]);
      setFlash('good');
      void syncMyScore(nextScore, false);
    } else {
      playTone('wrong');
      setCombo(0);
      setFlash('bad');
    }

    setTimeout(() => {
      setFlash('none');
      setRound(makeRound(words));
    }, 220);
  };

  const roomInviteUrl = useMemo(() => {
    if (!activeRoom) return '';
    const base =
      typeof window !== 'undefined' && !window.location.hostname.includes('localhost')
        ? `${window.location.origin}/`
        : 'https://kintinvocab.vercel.app/';
    return `${base}?room=${encodeURIComponent(activeRoom.code)}`;
  }, [activeRoom]);

  const handleCopyInvite = async () => {
    try {
      await navigator.clipboard.writeText(roomInviteUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  // ================= 1. LOBBY (Create or Join Room) =================
  if (!activeRoom) {
    return (
      <div className="mx-auto max-w-4xl px-3 py-4 sm:px-4 sm:py-6">
        <div className="mb-5 flex items-center justify-between">
          <button
            onClick={onBack}
            className="inline-flex items-center gap-1.5 rounded-xl bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 shadow-sm ring-1 ring-slate-200 hover:bg-slate-50"
          >
            <ArrowLeft className="h-4 w-4" />
            กลับ
          </button>

          <div className="text-center">
            <div className="text-xs font-bold text-indigo-600">🏠 โหมดสร้างห้องแข่งขัน</div>
            <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">
              สร้างห้อง หรือ เข้าร่วมห้องกับเพื่อน
            </h1>
          </div>

          <div className="w-16" />
        </div>

        <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
          {/* Card 1: Create New Room */}
          <form
            onSubmit={handleCreateRoom}
            className="animate-card-pop rounded-3xl border-2 border-indigo-200 bg-white/95 p-5 shadow-lg backdrop-blur-md sm:p-6"
          >
            <div className="mb-4 flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-indigo-600 text-white shadow">
                <Plus className="h-6 w-6" />
              </div>
              <div>
                <h2 className="text-lg font-bold text-slate-900">สร้างห้องใหม่</h2>
                <p className="text-xs text-slate-500">เปิดห้องแล้วส่งรหัส 4 หลักให้เพื่อนเข้ามาแข่ง</p>
              </div>
            </div>

            <div className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700">ชื่อห้อง</label>
                <input
                  type="text"
                  value={roomNameInput}
                  onChange={(e) => setRoomNameInput(e.target.value)}
                  maxLength={32}
                  className="w-full rounded-2xl border-2 border-slate-200 px-3.5 py-2.5 text-sm font-bold text-slate-900 outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-bold text-slate-700">
                  เลือกระดับชั้นคำศัพท์ที่ใช้แข่ง
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {CURRICULUM.map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => setRoomGrade(g.id)}
                      className={`flex items-center justify-center gap-1 rounded-xl border-2 py-2 text-xs font-bold transition ${
                        roomGrade === g.id
                          ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
                          : 'border-slate-200 bg-white text-slate-600 hover:border-indigo-300'
                      }`}
                    >
                      <span>{g.badgeEmoji}</span>
                      <span>{g.shortName}</span>
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="submit"
                className="w-full rounded-2xl border-b-4 border-indigo-800 bg-indigo-600 py-3.5 text-base font-bold text-white shadow-md transition hover:bg-indigo-500 active:translate-y-0.5 active:border-b-0"
              >
                + สร้างห้องแข่งขันเลย! 🚀
              </button>
            </div>
          </form>

          {/* Card 2: Join by Code or Active Rooms List */}
          <div className="animate-card-pop flex flex-col justify-between rounded-3xl border-2 border-emerald-200 bg-white/95 p-5 shadow-lg backdrop-blur-md sm:p-6">
            <div>
              <div className="mb-4 flex items-center gap-3">
                <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-500 text-white shadow">
                  <LogIn className="h-6 w-6" />
                </div>
                <div>
                  <h2 className="text-lg font-bold text-slate-900">เข้าร่วมห้องของเพื่อน</h2>
                  <p className="text-xs text-slate-500">กรอกรหัสห้อง 4 หลัก หรือเลือกจากห้องที่เปิดอยู่</p>
                </div>
              </div>

              <div className="flex gap-2">
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={joinCodeInput}
                  onChange={(e) => setJoinCodeInput(e.target.value.replace(/\D/g, ''))}
                  placeholder="รหัสห้อง เช่น 4829"
                  className="font-en flex-1 rounded-2xl border-2 border-slate-200 px-4 py-2.5 text-center text-lg font-bold tracking-widest text-slate-900 outline-none focus:border-emerald-500"
                />
                <button
                  type="button"
                  onClick={() => void handleJoinRoom(joinCodeInput)}
                  className="rounded-2xl border-b-4 border-emerald-700 bg-emerald-500 px-5 py-2.5 text-sm font-bold text-white shadow hover:bg-emerald-400 active:translate-y-0.5 active:border-b-0"
                >
                  เข้าห้อง
                </button>
              </div>

              {errorMsg && (
                <p className="mt-2 text-xs font-bold text-rose-600">{errorMsg}</p>
              )}

              {/* Open Rooms List */}
              <div className="mt-5">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-400">
                    ห้องที่เปิดอยู่ตอนนี้ ({openRooms.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => void fetchOpenRooms()}
                    className="inline-flex items-center gap-1 text-xs font-bold text-indigo-600 hover:underline"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${loadingRooms ? 'animate-spin' : ''}`} />
                    รีเฟรช
                  </button>
                </div>

                <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
                  {openRooms.length === 0 ? (
                    <div className="rounded-2xl bg-slate-50 p-4 text-center text-xs text-slate-400">
                      ยังไม่มีห้องที่เปิดอยู่ กด “สร้างห้องใหม่” ด้านซ้ายได้เลย!
                    </div>
                  ) : (
                    openRooms.map((r) => {
                      const g =
                        CURRICULUM.find((c) => c.id === r.gradeId) ?? CURRICULUM[0];
                      return (
                        <div
                          key={r.code}
                          className="flex items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-slate-50/70 p-3"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="font-en rounded-lg bg-indigo-600 px-2 py-0.5 text-xs font-bold text-white">
                                #{r.code}
                              </span>
                              <span className="truncate text-sm font-bold text-slate-900">
                                {r.roomName}
                              </span>
                            </div>
                            <div className="mt-0.5 text-[11px] text-slate-500">
                              ระดับ {g.shortName} • ผู้เล่น {r.players.length} คน •{' '}
                              {r.status === 'waiting' ? '🟢 รอเริ่ม' : '🔥 กำลังแข่ง'}
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => void handleJoinRoom(r.code)}
                            className="shrink-0 rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-bold text-white shadow-xs hover:bg-emerald-600"
                          >
                            เข้าร่วม
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ================= 2. WAITING LOBBY (Before Start) =================
  if (!isPlayingLocal && !finished) {
    return (
      <div className="mx-auto max-w-2xl px-3 py-5 sm:px-4">
        <div className="animate-card-pop rounded-3xl border-2 border-indigo-200 bg-white/95 p-6 text-center shadow-xl backdrop-blur-md sm:p-8">
          <div className="mb-3 flex items-center justify-between">
            <button
              type="button"
              onClick={() => setActiveRoom(null)}
              className="inline-flex items-center gap-1 rounded-xl bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-200"
            >
              <ArrowLeft className="h-4 w-4" />
              ออกจากห้อง
            </button>

            <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-800">
              🟢 ห้องรอเริ่มการแข่งขัน
            </span>
          </div>

          <h2 className="text-2xl font-bold text-slate-900">{activeRoom.roomName}</h2>
          <p className="text-xs font-semibold text-slate-500">
            คำศัพท์ระดับ {roomGradeObj.nameTh} ({roomGradeObj.shortName})
          </p>

          {/* Giant 4-digit Room Code Box */}
          <div className="my-5 inline-flex flex-col items-center rounded-3xl border-2 border-indigo-200 bg-indigo-50/70 px-8 py-4">
            <span className="text-xs font-bold uppercase tracking-wider text-indigo-500">
              รหัสเข้าห้อง (Room Code)
            </span>
            <span className="font-en mt-1 text-5xl font-bold tracking-[0.2em] text-indigo-700">
              {activeRoom.code}
            </span>

            <div className="mt-3 flex flex-wrap justify-center gap-2">
              <button
                type="button"
                onClick={handleCopyInvite}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-1.5 text-xs font-bold text-white shadow-xs hover:bg-indigo-700"
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? 'คัดลอกลิงก์ห้องแล้ว!' : 'คัดลอกลิงก์ชวนเพื่อน'}
              </button>

              <button
                type="button"
                onClick={() => setShowQr((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-white px-3.5 py-1.5 text-xs font-bold text-indigo-700 ring-1 ring-indigo-200 hover:bg-indigo-50"
              >
                <QrCode className="h-3.5 w-3.5" />
                QR เข้าห้อง
              </button>
            </div>

            {showQr && (
              <div className="mt-3 rounded-2xl bg-white p-3 shadow-xs">
                <QRCodeCanvas value={roomInviteUrl} size={140} fgColor="#1e1b4b" />
              </div>
            )}
          </div>

          {/* Players in Room */}
          <div className="mb-6 text-left">
            <div className="mb-2.5 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-400">
              <Users className="h-4 w-4 text-indigo-600" />
              ผู้เล่นในห้อง ({activeRoom.players.length} คน)
            </div>

            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
              {activeRoom.players.map((p) => (
                <div
                  key={p.playerId}
                  className="flex items-center gap-2.5 rounded-2xl border border-slate-200 bg-slate-50 p-2.5"
                >
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-white shadow-xs">
                    <AvatarDisplay
                      avatar={p.avatar}
                      alt={p.name}
                      className="h-full w-full"
                      emojiClassName="text-xl"
                    />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1">
                      <span className="truncate text-xs font-bold text-slate-900">
                        {p.name}
                      </span>
                      {p.playerId === activeRoom.hostId && (
                        <Crown className="h-3.5 w-3.5 shrink-0 fill-amber-400 text-amber-500" />
                      )}
                    </div>
                    <span className="text-[10px] font-semibold text-emerald-600">
                      พร้อมแล้ว
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={() => void handleStartGame()}
            className="w-full rounded-2xl border-b-4 border-emerald-700 bg-emerald-500 py-4 text-lg font-bold text-white shadow-lg transition hover:bg-emerald-400 active:translate-y-0.5 active:border-b-0"
          >
            🚀 เริ่มการแข่งขันเลย! (60 วินาที)
          </button>
        </div>
      </div>
    );
  }

  // ================= 3. FINISHED ROOM LEADERBOARD =================
  if (finished) {
    const sortedPlayers = [...activeRoom.players].sort((a, b) => b.score - a.score);
    const starsEarned = score >= 120 ? 3 : score >= 50 ? 2 : 1;

    return (
      <div className="mx-auto max-w-lg px-3 py-6 text-center">
        <div className="animate-card-pop rounded-3xl border-2 border-amber-200 bg-white p-6 shadow-xl sm:p-8">
          <div className="text-6xl">🏆</div>
          <h2 className="mt-2 text-2xl font-bold text-slate-900">
            สรุปผลห้อง {activeRoom.roomName}
          </h2>
          <p className="text-xs text-slate-500">รหัสห้อง #{activeRoom.code}</p>

          <div className="my-4 flex justify-center gap-2">
            {[1, 2, 3].map((s) => (
              <Star
                key={s}
                className={`h-10 w-10 ${
                  s <= starsEarned ? 'fill-amber-400 text-amber-400' : 'text-slate-200'
                }`}
              />
            ))}
          </div>

          {/* Room Ranking List */}
          <div className="my-5 space-y-2 text-left">
            {sortedPlayers.map((p, idx) => (
              <div
                key={p.playerId}
                className={`flex items-center justify-between rounded-2xl border-2 p-3 ${
                  idx === 0
                    ? 'border-amber-400 bg-amber-50/70'
                    : p.playerId === currentPlayer.id
                      ? 'border-indigo-400 bg-indigo-50/60'
                      : 'border-slate-100 bg-slate-50'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <span className="font-en flex h-7 w-7 items-center justify-center rounded-lg bg-slate-900 text-xs font-bold text-white">
                    #{idx + 1}
                  </span>
                  <div className="flex h-9 w-9 items-center justify-center overflow-hidden rounded-xl bg-white">
                    <AvatarDisplay avatar={p.avatar} className="h-full w-full" />
                  </div>
                  <span className="text-sm font-bold text-slate-900">{p.name}</span>
                </div>
                <span className="font-en text-lg font-bold text-indigo-600">
                  {p.score} pts
                </span>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => void handleStartGame()}
              className="inline-flex items-center justify-center gap-2 rounded-2xl border-2 border-slate-200 bg-white py-3 text-sm font-bold text-slate-700 hover:bg-slate-50"
            >
              <RotateCcw className="h-4 w-4" />
              แข่งรอบใหม่
            </button>
            <button
              type="button"
              onClick={() => setActiveRoom(null)}
              className="rounded-2xl bg-indigo-600 py-3 text-sm font-bold text-white shadow hover:bg-indigo-700"
            >
              กลับหน้าล็อบบี้
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ================= 4. ACTIVE 60s MULTIPLAYER ROOM BATTLE =================
  const multiplier = combo >= 5 ? 3 : combo >= 2 ? 2 : 1;

  return (
    <div className="mx-auto max-w-2xl px-3 py-4 sm:px-4">
      {/* HUD */}
      <div className="mb-3 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => {
            setIsPlayingLocal(false);
            setActiveRoom(null);
          }}
          className="inline-flex items-center gap-1 rounded-xl bg-white px-3 py-1.5 text-xs font-bold text-slate-700 shadow-xs ring-1 ring-slate-200"
        >
          <ArrowLeft className="h-4 w-4" />
          ออกห้อง #{activeRoom.code}
        </button>

        <div
          className={`flex items-center gap-1.5 rounded-2xl px-4 py-1.5 font-en text-lg font-bold shadow-sm ${
            timeLeft <= 10 ? 'animate-pulse bg-rose-500 text-white' : 'bg-white text-slate-800'
          }`}
        >
          <Timer className="h-5 w-5" />
          {timeLeft}s
        </div>

        <div className="flex items-center gap-1.5">
          {multiplier > 1 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-orange-500 px-2.5 py-1 text-xs font-bold text-white shadow">
              <Flame className="h-3.5 w-3.5" />x{multiplier}
            </span>
          )}
          <div className="rounded-2xl bg-indigo-600 px-3.5 py-1.5 font-en text-base font-bold text-white">
            {score} pts
          </div>
        </div>
      </div>

      {/* Live Room Scoreboard Strip */}
      <div className="mb-4 flex gap-2 overflow-x-auto rounded-2xl bg-white/90 p-2.5 shadow-sm ring-1 ring-indigo-100">
        {activeRoom.players.map((p, idx) => (
          <div
            key={p.playerId}
            className={`flex shrink-0 items-center gap-2 rounded-xl px-3 py-1.5 text-xs font-bold ${
              p.playerId === currentPlayer.id
                ? 'bg-indigo-600 text-white'
                : 'bg-slate-100 text-slate-800'
            }`}
          >
            <span className="font-en">#{idx + 1}</span>
            <div className="h-6 w-6 overflow-hidden rounded-md bg-white/20">
              <AvatarDisplay avatar={p.avatar} className="h-full w-full" />
            </div>
            <span className="max-w-[75px] truncate">{p.name}</span>
            <span className="font-en font-extrabold">{p.score}</span>
          </div>
        ))}
      </div>

      {/* Question Card */}
      <div
        className={`rounded-3xl border-2 bg-white p-5 text-center shadow-lg transition-colors sm:p-8 ${
          flash === 'good'
            ? 'border-emerald-400 bg-emerald-50/40'
            : flash === 'bad'
              ? 'border-rose-400 bg-rose-50/40'
              : 'border-slate-200'
        }`}
      >
        <div className="mb-1 flex items-center justify-center gap-1.5 text-xs font-bold text-indigo-600">
          <Trophy className="h-4 w-4" />
          {activeRoom.roomName} (#{activeRoom.code})
        </div>

        <div className="my-3 flex flex-col items-center">
          <div className="font-en text-4xl font-bold text-slate-900 sm:text-5xl">
            {round.target.word}
          </div>
          <button
            type="button"
            onClick={() => speakEnglish(round.target.word, ageGroup)}
            className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-4 py-1.5 text-xs font-bold text-indigo-700 hover:bg-indigo-100"
          >
            <Volume2 className="h-4 w-4" />
            ฟังเสียง
          </button>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3.5">
          {round.choices.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => handlePickChoice(c)}
              className="flex flex-col items-center justify-center rounded-2xl border-2 border-slate-200 bg-slate-50 p-4 transition hover:border-indigo-400 hover:bg-indigo-50/50 active:scale-95 sm:p-5"
            >
              <WordPicture word={c.word} emoji={c.emoji} size="md" />
              {ageGroup !== 'kindergarten' && (
                <span className="mt-2 text-sm font-bold text-slate-700">{c.thai}</span>
              )}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
