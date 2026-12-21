const tttGames = new Map();

const WIN_COMBOS = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8],
  [0, 3, 6], [1, 4, 7], [2, 5, 8],
  [0, 4, 8], [2, 4, 6]
];

const NUM_EMOJIS = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣'];

function renderBoard(board) {
  const cells = board.map((c, i) => (c === 'X' ? '❌' : c === 'O' ? '⭕' : NUM_EMOJIS[i]));
  return `${cells[0]}${cells[1]}${cells[2]}\n${cells[3]}${cells[4]}${cells[5]}\n${cells[6]}${cells[7]}${cells[8]}`;
}

function checkWinner(board) {
  for (const [a, b, c] of WIN_COMBOS) {
    if (board[a] && board[a] === board[b] && board[a] === board[c]) return board[a];
  }
  return board.every(Boolean) ? 'DRAW' : null;
}

async function formatUser(conn, jid) {
  const num = await global.resolveLidToNum(conn, jid);
  return {
    tag: `@${num}`,
    mentionJid: `${num}@s.whatsapp.net`
  };
}

export default {
  command: ['ttt', 'tresenraya', 'gato', 'delttt', 'delgato'],
  group: true,

  async before(m, { conn, chatId, sender, textBody }) {
    const game = tttGames.get(chatId);
    if (!game || game.status !== 'playing') return false;

    const clean = textBody.trim().toLowerCase();

    if (['rendirse', 'salir', 'abandonar'].includes(clean)) {
      if (sender !== game.playerX && sender !== game.playerO) return false;
      tttGames.delete(chatId);
      const u = await formatUser(conn, sender);
      await conn.sendMessage(chatId, {
        text: `🏳️ ${u.tag} se ha rendido. *¡Fin de la partida!*`,
        mentions: [u.mentionJid]
      }, { quoted: m });
      return true;
    }

    if (!/^[1-9]$/.test(clean)) return false;
    const expectedPlayer = game.turn === 'X' ? game.playerX : game.playerO;
    if (sender !== expectedPlayer) return false;

    const idx = parseInt(clean, 10) - 1;
    if (game.board[idx]) {
      await m.reply('⚠️ Esa casilla ya está ocupada. Elige otra del 1 al 9.');
      return true;
    }

    game.board[idx] = game.turn;
    const result = checkWinner(game.board);
    const boardStr = renderBoard(game.board);

    const uX = await formatUser(conn, game.playerX);
    const uO = await formatUser(conn, game.playerO);

    if (result === 'X' || result === 'O') {
      tttGames.delete(chatId);
      const winner = result === 'X' ? uX : uO;
      await conn.sendMessage(chatId, {
        text: `🎮 *TRES EN RAYA*\n\n${boardStr}\n\n🏆 *¡Ganador:* ${winner.tag} (${result === 'X' ? '❌' : '⭕'})!`,
        mentions: [winner.mentionJid]
      }, { quoted: m });
      return true;
    }

    if (result === 'DRAW') {
      tttGames.delete(chatId);
      await conn.sendMessage(chatId, {
        text: `🎮 *TRES EN RAYA*\n\n${boardStr}\n\n🤝 *¡Empate!* Nadie ganó esta ronda.`
      }, { quoted: m });
      return true;
    }

    game.turn = game.turn === 'X' ? 'O' : 'X';
    const nextUser = game.turn === 'X' ? uX : uO;

    await conn.sendMessage(chatId, {
      text: `🎮 *TRES EN RAYA*\n\n${boardStr}\n\nTurno de: ${nextUser.tag} (${game.turn === 'X' ? '❌' : '⭕'})\n_(Envía un número del 1 al 9 o "rendirse")_`,
      mentions: [nextUser.mentionJid]
    }, { quoted: m });

    return true;
  },

  async run(m, { conn, chatId, sender, command }) {
    if (command === 'delttt' || command === 'delgato') {
      if (!tttGames.has(chatId)) return m.reply('⚠️ No hay ninguna partida activa en este grupo.');
      tttGames.delete(chatId);
      return m.reply('🗑️ Partida de Tres en Raya eliminada.');
    }

    const existing = tttGames.get(chatId);
    const uSender = await formatUser(conn, sender);

    if (!existing) {
      tttGames.set(chatId, {
        status: 'waiting',
        playerX: sender,
        playerO: null,
        board: Array(9).fill(null),
        turn: 'X'
      });
      return conn.sendMessage(chatId, {
        text: `🎮 *TRES EN RAYA*\n\n${uSender.tag} (❌) ha creado una sala.\nPara unirte, escribe *${global.prefix[0]}gato*`,
        mentions: [uSender.mentionJid]
      }, { quoted: m });
    }

    if (existing.status === 'waiting') {
      if (existing.playerX === sender) {
        return m.reply('⏳ Ya estás esperando rival. Dile a alguien que escriba *.gato* o usa *.delgato* para cancelar.');
      }

      existing.playerO = sender;
      existing.status = 'playing';

      const uX = await formatUser(conn, existing.playerX);
      const uO = await formatUser(conn, existing.playerO);

      return conn.sendMessage(chatId, {
        text: `🎮 *¡PARTIDA INICIADA!*\n\n❌ ${uX.tag}\n⭕ ${uO.tag}\n\n${renderBoard(existing.board)}\n\nTurno de: ${uX.tag} (❌)\n_(Responde con un número del 1 al 9)_`,
        mentions: [uX.mentionJid, uO.mentionJid]
      }, { quoted: m });
    }

    return m.reply('⚠️ Ya hay una partida en curso en este grupo. Usa *.delgato* si quieres terminarla.');
  }
};
