async function formatUser(conn, chatId, jid) {
  const num = await global.resolveLidToNum(conn, jid, chatId);
  return {
    tag: `@${num}`,
    mentionJid: `${num}@s.whatsapp.net`
  };
}

export default {
  command: ['ppt', 'dado', 'moneda', 'pregunta', 'amor', 'top'],

  async run(m, { conn, chatId, sender, isGroup, command, text }) {
    if (command === 'ppt') {
      const opciones = ['piedra', 'papel', 'tijera'];
      const emojis = { piedra: '🪨', papel: '📄', tijera: '✂️' };
      const userChoice = text.trim().toLowerCase();

      if (!opciones.includes(userChoice)) {
        return m.reply(`✊✋✌️ *PIEDRA, PAPEL O TIJERA*\n\nUso: *${global.prefix[0]}ppt piedra* | *papel* | *tijera*`);
      }

      const botChoice = opciones[Math.floor(Math.random() * opciones.length)];
      let resultado = '🤝 *¡Empate!*';

      if (
        (userChoice === 'piedra' && botChoice === 'tijera') ||
        (userChoice === 'papel' && botChoice === 'piedra') ||
        (userChoice === 'tijera' && botChoice === 'papel')
      ) {
        resultado = '🏆 *¡Ganaste!*';
      } else if (userChoice !== botChoice) {
        resultado = '💀 *¡Perdiste!*';
      }

      return m.reply(`Tú elegiste: ${emojis[userChoice]} *${userChoice}*\nYo elegí: ${emojis[botChoice]} *${botChoice}*\n\n${resultado}`);
    }

    if (command === 'dado') {
      const num = Math.floor(Math.random() * 6) + 1;
      const caras = ['⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];
      return m.reply(`🎲 Lanzaste el dado y salió: *${num}* ${caras[num - 1]}`);
    }

    if (command === 'moneda') {
      const res = Math.random() < 0.5 ? '🪙 *¡Cara!*' : '🦅 *¡Cruz!*';
      return m.reply(`Lanzaste una moneda al aire...\n\nResultado: ${res}`);
    }

    if (command === 'pregunta') {
      if (!text) return m.reply(`🎱 Hazme una pregunta.\nEjemplo: *${global.prefix[0]}pregunta ¿Hoy voy a ganar?*`);
      const respuestas = [
        'Sí, totalmente.', 'Es muy probable.', 'Sin duda alguna.',
        'Pregunta de nuevo más tarde.', 'No estoy seguro ahora.',
        'Mejor no te lo digo.', 'No cuentes con ello.', 'Mis fuentes dicen que no.', 'Definitivamente no.'
      ];
      const r = respuestas[Math.floor(Math.random() * respuestas.length)];
      return m.reply(`🎱 *Pregunta:* ${text}\n💬 *Respuesta:* ${r}`);
    }

    if (command === 'amor') {
      const target = global.getTargetUser(m, text ? text.split(/\s+/) : []);
      if (!target) return m.reply(`💘 Etiqueta o responde a alguien para calcular su compatibilidad.\nEjemplo: *${global.prefix[0]}amor @usuario*`);

      const u1 = await formatUser(conn, chatId, sender);
      const u2 = await formatUser(conn, chatId, target);
      const pct = Math.floor(Math.random() * 101);
      const barra = '❤️'.repeat(Math.round(pct / 10)) + '🖤'.repeat(10 - Math.round(pct / 10));

      return conn.sendMessage(chatId, {
        text: `💘 *MEDIDOR DE AMOR*\n\n${u1.tag} 💕 ${u2.tag}\n\nCompatibilidad: *${pct}%*\n${barra}`,
        mentions: [u1.mentionJid, u2.mentionJid]
      }, { quoted: m });
    }

    if (command === 'top') {
      if (!isGroup) return m.reply('⚠️ Este comando solo funciona en grupos.');
      if (!text) return m.reply(`🏆 Escribe el tema del top.\nEjemplo: *${global.prefix[0]}top más pros*`);

      const meta = await global.getGroupMetadata(conn, chatId);
      const participants = meta?.participants || [];
      if (participants.length === 0) return m.reply('⚠️ No se encontraron miembros en este grupo.');

      const cantidad = Math.min(5, participants.length);
      const shuffled = [...participants].sort(() => Math.random() - 0.5).slice(0, cantidad);
      const medallas = ['🥇', '🥈', '🥉', '4️⃣', '5️⃣'];
      const lines = [];
      const mentions = [];

      for (let i = 0; i < shuffled.length; i++) {
        const u = await formatUser(conn, chatId, shuffled[i].id);
        lines.push(`${medallas[i]} ${u.tag}`);
        mentions.push(u.mentionJid);
      }

      return conn.sendMessage(chatId, {
        text: `🏆 *TOP ${cantidad} ${text.toUpperCase()}*\n\n${lines.join('\n')}`,
        mentions
      }, { quoted: m });
    }
  }
};
