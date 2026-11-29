import type { VercelRequest, VercelResponse } from '@vercel/node';
import type { RowDataPacket } from 'mysql2';
import { ensureSchema, getPool, isDbConfigured } from './_db.js';

interface RoomRow extends RowDataPacket {
  code: string;
  room_name: string;
  host_id: string;
  host_name: string;
  grade_id: string;
  status: string;
  created_at: Date | string;
}

interface RoomPlayerRow extends RowDataPacket {
  room_code: string;
  player_id: string;
  player_name: string;
  player_avatar: string;
  score: number;
  is_finished: number;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (!isDbConfigured()) {
    return res.status(503).json({ ok: false, error: 'Database not configured' });
  }

  try {
    await ensureSchema();
    const db = getPool();

    if (req.method === 'GET') {
      const code = String(req.query.code || '').trim();
      if (code) {
        const [rooms] = await db.query<RoomRow[]>(
          'SELECT * FROM rooms WHERE code = ? LIMIT 1',
          [code]
        );
        if (rooms.length === 0) {
          return res.status(404).json({ ok: false, error: 'ไม่พบห้องนี้' });
        }
        const [players] = await db.query<RoomPlayerRow[]>(
          'SELECT * FROM room_players WHERE room_code = ? ORDER BY score DESC, updated_at ASC',
          [code]
        );
        const r = rooms[0];
        return res.status(200).json({
          ok: true,
          room: {
            code: r.code,
            roomName: r.room_name,
            hostId: r.host_id,
            hostName: r.host_name,
            gradeId: r.grade_id,
            status: r.status,
            players: players.map((p) => ({
              playerId: p.player_id,
              name: p.player_name,
              avatar: p.player_avatar,
              score: p.score,
              isFinished: Boolean(p.is_finished),
            })),
          },
        });
      }

      // List recent active rooms (within last 3 hours)
      const [rooms] = await db.query<RoomRow[]>(
        'SELECT * FROM rooms WHERE created_at >= DATE_SUB(NOW(), INTERVAL 3 HOUR) ORDER BY created_at DESC LIMIT 20'
      );
      const [allPlayers] = await db.query<RoomPlayerRow[]>(
        'SELECT * FROM room_players ORDER BY score DESC'
      );

      const byRoom = new Map<string, RoomPlayerRow[]>();
      allPlayers.forEach((p) => {
        const list = byRoom.get(p.room_code) ?? [];
        list.push(p);
        byRoom.set(p.room_code, list);
      });

      return res.status(200).json({
        ok: true,
        rooms: rooms.map((r) => ({
          code: r.code,
          roomName: r.room_name,
          hostId: r.host_id,
          hostName: r.host_name,
          gradeId: r.grade_id,
          status: r.status,
          players: (byRoom.get(r.code) ?? []).map((p) => ({
            playerId: p.player_id,
            name: p.player_name,
            avatar: p.player_avatar,
            score: p.score,
            isFinished: Boolean(p.is_finished),
          })),
        })),
      });
    }

    if (req.method === 'POST') {
      const body = req.body as {
        action?: 'create' | 'join' | 'start' | 'score' | 'reset';
        code?: string;
        roomName?: string;
        gradeId?: string;
        player?: { id: string; name: string; avatar: string };
        score?: number;
        isFinished?: boolean;
      };

      const action = body?.action;
      const code = String(body?.code || '').trim();

      if (action === 'create' && body.player && code) {
        await db.query(
          `INSERT INTO rooms (code, room_name, host_id, host_name, grade_id, status, created_at)
           VALUES (?, ?, ?, ?, ?, 'waiting', NOW())
           ON DUPLICATE KEY UPDATE
             room_name = VALUES(room_name),
             host_id = VALUES(host_id),
             host_name = VALUES(host_name),
             grade_id = VALUES(grade_id),
             status = 'waiting',
             created_at = NOW()`,
          [
            code,
            body.roomName || `ห้องของ ${body.player.name}`,
            body.player.id,
            body.player.name,
            body.gradeId || 'k1',
          ]
        );
        await db.query('DELETE FROM room_players WHERE room_code = ?', [code]);
        await db.query(
          `INSERT INTO room_players (room_code, player_id, player_name, player_avatar, score, is_finished, updated_at)
           VALUES (?, ?, ?, ?, 0, 0, NOW())`,
          [code, body.player.id, body.player.name, body.player.avatar || '🦁']
        );
        return res.status(200).json({ ok: true, code });
      }

      if (action === 'join' && body.player && code) {
        await db.query(
          `INSERT INTO room_players (room_code, player_id, player_name, player_avatar, score, is_finished, updated_at)
           VALUES (?, ?, ?, ?, 0, 0, NOW())
           ON DUPLICATE KEY UPDATE
             player_name = VALUES(player_name),
             player_avatar = VALUES(player_avatar),
             updated_at = NOW()`,
          [code, body.player.id, body.player.name, body.player.avatar || '🦁']
        );
        return res.status(200).json({ ok: true });
      }

      if (action === 'start' && code) {
        await db.query("UPDATE rooms SET status = 'playing' WHERE code = ?", [code]);
        await db.query(
          'UPDATE room_players SET score = 0, is_finished = 0 WHERE room_code = ?',
          [code]
        );
        return res.status(200).json({ ok: true });
      }

      if (action === 'reset' && code) {
        await db.query("UPDATE rooms SET status = 'waiting' WHERE code = ?", [code]);
        await db.query(
          'UPDATE room_players SET score = 0, is_finished = 0 WHERE room_code = ?',
          [code]
        );
        return res.status(200).json({ ok: true });
      }

      if (action === 'score' && body.player && code) {
        await db.query(
          `UPDATE room_players
           SET score = ?, is_finished = ?, updated_at = NOW()
           WHERE room_code = ? AND player_id = ?`,
          [body.score ?? 0, body.isFinished ? 1 : 0, code, body.player.id]
        );
        return res.status(200).json({ ok: true });
      }

      return res.status(400).json({ ok: false, error: 'Invalid room action' });
    }

    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Room database error',
    });
  }
}
