const tttGames = new Map();

const WIN_COMBOS = [
  new Array(0, 1, 2),
  new Array(3, 4, 5),
  new Array(6, 7, 8),
  new Array(0, 3, 6),
  new Array(1, 4, 7),
  new Array(2, 5, 8),
  new Array(0, 4, 8),
  new Array(2, 4, 6)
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

function getBotMove(board) {
  for (const symbol of ['O', 'X']) {
    for (const [a, b, c] of WIN_COMBOS) {
      const line = [board[a], board[b], board[c]];
      if (line.filter(v => v === symbol).length === 2 && line.includes(null)) {
        if (board[a] === null) return a;
        if (board[b] === null) return b;
        if (board[c] === null) return c;
      }
    }
  }
  if (board[4] === null) return 4;
  const preferred = [0, 2, 6, 8, 1, 3, 5, 7].filter(i => board[i] === null);
  return preferred[Math.floor(Math.random() * preferred.length)];
}

async function formatUser(conn, chatId, jid) {
  const num = await global.resolveLidToNum(conn, jid, chatId);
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

    const clean = String(textBody || m.text || m.body || m.message?.conversation || m.message?.extendedTextMessage?.text || '').trim().toLowerCase();
    const uSender = await formatUser(conn, chatId, sender);

    if (['rendirse', 'salir', 'abandonar'].includes(clean)) {
      if (uSender.mentionJid !== game.playerX && uSender.mentionJid !== game.playerO) return false;
      tttGames.delete(chatId);
      await conn.sendMessage(chatId, {
        text: `🏳️ ${uSender.tag} se ha rendido. *¡Fin de la partida!*`,
        mentions: [uSender.mentionJid]
      }, { quoted: m });
      return true;
    }

    if (!/^[1-9]$/.test(clean)) return false;
    const expectedPlayer = game.turn === 'X' ? game.playerX : game.playerO;
    if (uSender.mentionJid !== expectedPlayer) return false;

    const idx = parseInt(clean, 10) - 1;
    if (game.board[idx]) {
      await m.reply('⚠️ Esa casilla ya está ocupada. Elige otra del 1 al 9.');
      return true;
    }

    game.board[idx] = game.turn;
    let result = checkWinner(game.board);
    const uX = await formatUser(conn, chatId, game.playerX);

    if (game.isBot) {
      if (result === 'X') {
        tttGames.delete(chatId);
        await conn.sendMessage(chatId, {
          text: `🎮 *TRES EN RAYA vs BOT*\n\n${renderBoard(game.board)}\n\n🏆 *¡Ganaste,* ${uX.tag} (❌)!`,
          mentions: [uX.mentionJid]
        }, { quoted: m });
        return true;
      }

      if (result === 'DRAW') {
        tttGames.delete(chatId);
        await conn.sendMessage(chatId, {
          text: `🎮 *TRES EN RAYA vs BOT*\n\n${renderBoard(game.board)}\n\n🤝 *¡Empate!* Jugaste bien.`
        }, { quoted: m });
        return true;
      }

      const botIdx = getBotMove(game.board);
      game.board[botIdx] = 'O';
      result = checkWinner(game.board);

      if (result === 'O') {
        tttGames.delete(chatId);
        await conn.sendMessage(chatId, {
          text: `🎮 *TRES EN RAYA vs BOT*\n\n${renderBoard(game.board)}\n\n🤖 *¡Ganó AquaBot (⭕)!* Mejor suerte la próxima, ${uX.tag}.`,
          mentions: [uX.mentionJid]
        }, { quoted: m });
        return true;
      }

      if (result === 'DRAW') {
        tttGames.delete(chatId);
        await conn.sendMessage(chatId, {
          text: `🎮 *TRES EN RAYA vs BOT*\n\n${renderBoard(game.board)}\n\n🤝 *¡Empate!* Nadie ganó esta ronda.`
        }, { quoted: m });
        return true;
      }

      await conn.sendMessage(chatId, {
        text: `🎮 *TRES EN RAYA vs BOT*\n\n${renderBoard(game.board)}\n\nTu turno: ${uX.tag} (❌)\n_(Envía un número del 1 al 9 o "rendirse")_`,
        mentions: [uX.mentionJid]
      }, { quoted: m });

      return true;
    }

    const uO = await formatUser(conn, chatId, game.playerO);

    if (result === 'X' || result === 'O') {
      tttGames.delete(chatId);
      const winner = result === 'X' ? uX : uO;
      await conn.sendMessage(chatId, {
        text: `🎮 *TRES EN RAYA*\n\n${renderBoard(game.board)}\n\n🏆 *¡Ganador:* ${winner.tag} (${result === 'X' ? '❌' : '⭕'})!`,
        mentions: [winner.mentionJid]
      }, { quoted: m });
      return true;
    }

    if (result === 'DRAW') {
      tttGames.delete(chatId);
      await conn.sendMessage(chatId, {
        text: `🎮 *TRES EN RAYA*\n\n${renderBoard(game.board)}\n\n🤝 *¡Empate!* Nadie ganó esta ronda.`
      }, { quoted: m });
      return true;
    }

    game.turn = game.turn === 'X' ? 'O' : 'X';
    const nextUser = game.turn === 'X' ? uX : uO;

    await conn.sendMessage(chatId, {
      text: `🎮 *TRES EN RAYA*\n\n${renderBoard(game.board)}\n\nTurno de: ${nextUser.tag} (${game.turn === 'X' ? '❌' : '⭕'})\n_(Envía un número del 1 al 9 o "rendirse")_`,
      mentions: [nextUser.mentionJid]
    }, { quoted: m });

    return true;
  },

  async run(m, { conn, chatId, sender, command, text }) {
    if (command === 'delttt' || command === 'delgato') {
      if (!tttGames.has(chatId)) return m.reply('⚠️ No hay ninguna partida activa en este grupo.');
      tttGames.delete(chatId);
      return m.reply('🗑️ Partida de Tres en Raya eliminada.');
    }

    const existing = tttGames.get(chatId);
    const uSender = await formatUser(conn, chatId, sender);
    const vsBot = text.trim().toLowerCase() === 'bot';

    if (!existing) {
      if (vsBot) {
        const board = Array(9).fill(null);
        tttGames.set(chatId, {
          status: 'playing',
          isBot: true,
          playerX: uSender.mentionJid,
          playerO: 'BOT',
          board,
          turn: 'X'
        });
        return conn.sendMessage(chatId, {
          text: `🎮 *TRES EN RAYA vs BOT*\n\n❌ ${uSender.tag}\n⭕ *AquaBot*\n\n${renderBoard(board)}\n\nTu turno: ${uSender.tag} (❌)\n_(Envía un número del 1 al 9 o "rendirse")_`,
          mentions: [uSender.mentionJid]
        }, { quoted: m });
      }

      tttGames.set(chatId, {
        status: 'waiting',
        isBot: false,
        playerX: uSender.mentionJid,
        playerO: null,
        board: Array(9).fill(null),
        turn: 'X'
      });
      return conn.sendMessage(chatId, {
        text: `🎮 *TRES EN RAYA*\n\n${uSender.tag} (❌) ha creado una sala.\nPara unirte, escribe *${global.prefix[0]}gato*\n_(O escribe *${global.prefix[0]}gato bot* para jugar contra mí)_`,
        mentions: [uSender.mentionJid]
      }, { quoted: m });
    }

    if (existing.status === 'waiting') {
      if (existing.playerX === uSender.mentionJid) {
        return m.reply('⏳ Ya estás esperando rival. Dile a alguien que escriba *.gato* o usa *.delgato* para cancelar.');
      }

      existing.playerO = uSender.mentionJid;
      existing.status = 'playing';

      const uX = await formatUser(conn, chatId, existing.playerX);
      const uO = await formatUser(conn, chatId, existing.playerO);

      return conn.sendMessage(chatId, {
        text: `🎮 *¡PARTIDA INICIADA!*\n\n❌ ${uX.tag}\n⭕ ${uO.tag}\n\n${renderBoard(existing.board)}\n\nTurno de: ${uX.tag} (❌)\n_(Responde con un número del 1 al 9)_`,
        mentions: [uX.mentionJid, uO.mentionJid]
      }, { quoted: m });
    }

    return m.reply('⚠️ Ya hay una partida en curso en este grupo. Usa *.delgato* si quieres terminarla.');
  }
};
