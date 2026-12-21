import './config.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import pino from 'pino';
import { Boom } from '@hapi/boom';
import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore,
  Browsers,
  jidNormalizedUser,
} from '@whiskeysockets/baileys';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const sessionDir = path.join(__dirname, global.sessionName || 'AquaSession');
const pluginsDir = path.join(__dirname, 'plugins');
const dbPath = path.join(__dirname, 'database.json');
const dbTmpPath = path.join(__dirname, 'database.json.tmp');

// --- UTILIDADES GLOBALES ---
global.cleanId = (jid) => {
  if (!jid || typeof jid !== 'string') return '';
  return jid.split('@')[0].split(':')[0].replace(/[^0-9]/g, '');
};

const normPhone = (raw) => {
  const num = global.cleanId(raw);
  if (!num) return '';
  if (num.startsWith('521') && num.length === 13) return '52' + num.slice(3);
  if (num.startsWith('571') && num.length === 13) return '57' + num.slice(3);
  return num;
};

global.getTargetUser = (m, args) => {
  const quoted = m.message?.extendedTextMessage?.contextInfo;
  let rawTarget = null;
  if (quoted?.participant) rawTarget = jidNormalizedUser(quoted.participant);
  else if (quoted?.mentionedJid?.length) rawTarget = jidNormalizedUser(quoted.mentionedJid[0]);
  else {
    const textNum = (args[0] || '').replace(/[^0-9]/g, '');
    if (textNum.length >= 7 && textNum.length <= 15) return `${textNum}@s.whatsapp.net`;
  }
  if (!rawTarget) return null;

  // Si es @lid, buscamos su equivalente real en la caché del grupo o en los archivos lid-mapping
  if (rawTarget.endsWith('@lid')) {
    const lidClean = global.cleanId(rawTarget);
    const cachedGroup = groupCache.get(m.chat)?.data;
    const found = cachedGroup?.participants?.find(p => global.cleanId(p.lid) === lidClean || global.cleanId(p.id) === lidClean);
    if (found?.phoneNumber) return `${global.cleanId(found.phoneNumber)}@s.whatsapp.net`;
    if (found?.id && !found.id.endsWith('@lid')) return jidNormalizedUser(found.id);
    const mapFile = path.join(sessionDir, `lid-mapping-${lidClean}_reverse.json`);
    if (fs.existsSync(mapFile)) {
      try {
        const pn = JSON.parse(fs.readFileSync(mapFile, 'utf8'));
        if (pn) return `${normPhone(String(pn))}@s.whatsapp.net`;
      } catch {}
    }
  }
  return rawTarget;
};

// --- CACHÉ DE METADATOS DE GRUPOS (5 MIN) ---
const groupCache = new Map();
const GROUP_CACHE_TTL = 5 * 60 * 1000;

global.getGroupMetadata = async (conn, jid) => {
  const cached = groupCache.get(jid);
  if (cached && Date.now() - cached.ts < GROUP_CACHE_TTL) return cached.data;
  try {
    const data = await conn.groupMetadata(jid);
    groupCache.set(jid, { data, ts: Date.now() });
    return data;
  } catch {
    return cached?.data || null;
  }
};

const clearGroupCache = (jid) => {
  if (jid) groupCache.delete(jid);
  else groupCache.clear();
};

// --- BASE DE DATOS ATÓMICA EN MEMORIA + DISCO ---
const defaultDB = {
  users: {},
  chats: {},
  settings: {
    self: false,
    gconly: false,
    pconly: false,
    antiprivado: false,
  },
};

function loadDB() {
  try {
    if (fs.existsSync(dbPath)) {
      const parsed = JSON.parse(fs.readFileSync(dbPath, 'utf-8'));
      return {
        users: parsed.users || {},
        chats: parsed.chats || {},
        settings: { ...defaultDB.settings, ...(parsed.settings || {}) },
      };
    }
  } catch {}
  return structuredClone(defaultDB);
}

global.db = loadDB();

let saveTimeout = null;
function writeDBSync() {
  try {
    for (const [uid, udata] of Object.entries(global.db.users)) {
      if (!udata || Object.keys(udata).length === 0) delete global.db.users[uid];
    }
    fs.writeFileSync(dbTmpPath, JSON.stringify(global.db, null, 2));
    fs.renameSync(dbTmpPath, dbPath);
  } catch {}
}

global.saveDB = () => {
  if (saveTimeout) return;
  saveTimeout = setTimeout(() => {
    saveTimeout = null;
    writeDBSync();
  }, 1500);
};

// --- LIMPIEZA SEGURA DE SESIÓN ---
export function limpiarSesion(deep = false) {
  if (!fs.existsSync(sessionDir)) return 0;
  let count = 0;
  const maxAge = deep ? 0 : 2 * 60 * 60 * 1000;
  const now = Date.now();

  for (const file of fs.readdirSync(sessionDir)) {
    if (file === 'creds.json' || file.startsWith('lid-mapping-')) continue;
    const fullPath = path.join(sessionDir, file);
    try {
      const stat = fs.statSync(fullPath);
      if (stat.isFile() && (deep || now - stat.mtimeMs > maxAge)) {
        fs.unlinkSync(fullPath);
        count++;
      }
    } catch {}
  }
  return count;
}

setInterval(() => limpiarSesion(false), 6 * 60 * 60 * 1000);

// --- CARGA DE PLUGINS ---
const plugins = [];
async function loadPlugins() {
  plugins.length = 0;
  if (!fs.existsSync(pluginsDir)) return;
  for (const file of fs.readdirSync(pluginsDir).filter((f) => f.endsWith('.js'))) {
    try {
      const mod = await import(`${pathToFileURL(path.join(pluginsDir, file)).href}?v=${Date.now()}`);
      if (mod.default) plugins.push({ name: file, ...mod.default });
    } catch (err) {
      console.error(`Error cargando plugin ${file}:`, err.message);
    }
  }
}

// --- RESOLVER LID A NÚMERO ---
const lidCache = new Map();

global.resolveLidToNum = async (conn, jid, chatId = '') => {
  if (!jid) return '';
  if (!jid.endsWith('@lid')) return jid.split('@')[0].split(':')[0];
  if (lidCache.has(jid)) return lidCache.get(jid);

  if (lidCache.size > 5000) lidCache.clear();

  if (chatId && chatId.endsWith('@g.us')) {
    const meta = await global.getGroupMetadata(conn, chatId).catch(() => null);
    for (const p of meta?.participants || []) {
      const real = p.phoneNumber || (p.jid && !p.jid.endsWith('@lid') ? p.jid : '');
      if (p.id && real) lidCache.set(p.id, real.split('@')[0].split(':')[0]);
      if (p.lid && real) lidCache.set(p.lid, real.split('@')[0].split(':')[0]);
    }
    if (lidCache.has(jid)) return lidCache.get(jid);
  }

  return jid.split('@')[0].split(':')[0];
};

// --- CONEXIÓN PRINCIPAL ---
let pairingRequested = false;

async function startBot() {
  await loadPlugins();
  if (!fs.existsSync(sessionDir)) fs.mkdirSync(sessionDir, { recursive: true });

  const { state, saveCreds } = await useMultiFileAuthState(sessionDir);
  const { version } = await fetchLatestBaileysVersion();
  const logger = pino({ level: 'silent' });

  const conn = makeWASocket({
    version,
    logger,
    auth: {
      creds: state.creds,
      keys: makeCacheableSignalKeyStore(state.keys, logger),
    },
    browser: Browsers.macOS('Chrome'),
    printQRInTerminal: false,
    markOnlineOnConnect: false,
    syncFullHistory: false,
    generateHighQualityLinkPreview: false,
    getMessage: async () => undefined,
  });

  if (!state.creds.registered && global.botNumber && !pairingRequested) {
    pairingRequested = true;
    setTimeout(async () => {
      try {
        const cleanBot = global.botNumber.replace(/[^0-9]/g, '');
        const code = await conn.requestPairingCode(cleanBot);
        const formattedCode = code?.match(/.{1,4}/g)?.join('-') || code;
        console.log('\x1b[32m\n========================================');
        console.log(`  CÓDIGO DE VINCULACIÓN: ${formattedCode}  `);
        console.log('========================================\n\x1b[0m');
      } catch (e) {
        pairingRequested = false;
        console.error('Error al pedir código:', e.message);
      }
    }, 3000);
  }

  conn.ev.on('creds.update', saveCreds);

  conn.ev.on('connection.update', ({ connection, lastDisconnect }) => {
    if (connection === 'open') {
      console.log(`✅ ${global.wm || 'Bot'} conectado correctamente.`);
    } else if (connection === 'close') {
      const statusCode = new Boom(lastDisconnect?.error)?.output?.statusCode;
      if (statusCode === DisconnectReason.loggedOut) {
        console.log(`❌ Sesión cerrada. Borra ${global.sessionName || 'AquaSession'} y vuelve a vincular.`);
        process.exit(1);
      } else {
        setTimeout(() => startBot(), 3000);
      }
    }
  });

  conn.ev.on('groups.update', (updates) => {
    for (const u of updates) clearGroupCache(u.id);
  });

  conn.ev.on('group-participants.update', async (ev) => {
    try {
      const chatData = global.db.chats[ev.id];
      if (!chatData?.detect) return;
      clearGroupCache(ev.id);
      for (const p of ev.participants || []) {
        const num = global.cleanId(p);
        if (ev.action === 'add') {
          await conn.sendMessage(ev.id, { text: `👋 Bienvenido/a @${num} al grupo.`, mentions: [p] });
        } else if (ev.action === 'remove') {
          await conn.sendMessage(ev.id, { text: `🚪 @${num} salió o fue eliminado del grupo.`, mentions: [p] });
        } else if (ev.action === 'promote') {
          await conn.sendMessage(ev.id, { text: `👑 @${num} ahora es administrador.`, mentions: [p] });
        } else if (ev.action === 'demote') {
          await conn.sendMessage(ev.id, { text: `📉 @${num} ya no es administrador.`, mentions: [p] });
        }
      }
    } catch {}
  });

  conn.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;

    for (const msg of messages) {
      try {
        if (!msg.message || msg.key.remoteJid === 'status@broadcast') continue;
        const receivedAt = performance.now();

        const chatId = msg.key.remoteJid;
        const isGroup = chatId.endsWith('@g.us');
        const sender = isGroup
          ? msg.key.participant || msg.participant || chatId
          : msg.key.fromMe
          ? conn.user?.id || chatId
          : chatId;

        const msgContent =
          msg.message.ephemeralMessage?.message ||
          msg.message.viewOnceMessage?.message ||
          msg.message.viewOnceMessageV2?.message ||
          msg.message;

        const textBody =
          msgContent.conversation ||
          msgContent.extendedTextMessage?.text ||
          msgContent.imageMessage?.caption ||
          msgContent.videoMessage?.caption ||
          '';

        const currentOwners = new Set([
          ...(global.owner || []).map((o) => normPhone(Array.isArray(o) ? o[0] : o)),
          normPhone(global.botNumber),
        ]);

        const senderNum = await resolveLidToNum(conn, sender);
        const altJid = msg.key.participantAlt || msg.key.participantPn || msg.key.remoteJidAlt || msg.key.senderPn || '';
        const altNum = await resolveLidToNum(conn, altJid);
        const botNum = normPhone(conn.user?.id);
        const botLid = normPhone(conn.user?.lid);

        let isOwner =
          msg.key.fromMe ||
          (botNum && (senderNum === botNum || altNum === botNum)) ||
          (botLid && (senderNum === botLid || altNum === botLid)) ||
          currentOwners.has(senderNum) ||
          (altNum && currentOwners.has(altNum));

        let groupMetadata = null;
        let isAdmin = false;
        let isBotAdmin = false;

        if (isGroup) {
          groupMetadata = await global.getGroupMetadata(conn, chatId);
          let participants = groupMetadata?.participants || [];
          let userObj = participants.find(
            (p) =>
              global.cleanId(p.id) === global.cleanId(sender) ||
              global.cleanId(p.lid) === global.cleanId(sender) ||
              (altJid && (global.cleanId(p.id) === global.cleanId(altJid) || global.cleanId(p.jid) === global.cleanId(altJid))) ||
              normPhone(p.phoneNumber) === senderNum ||
              (altNum && normPhone(p.phoneNumber) === altNum)
          );
          if (!userObj && !isOwner) {
            clearGroupCache(chatId);
            groupMetadata = await global.getGroupMetadata(conn, chatId);
            participants = groupMetadata?.participants || [];
            userObj = participants.find(
              (p) =>
                global.cleanId(p.id) === global.cleanId(sender) ||
                global.cleanId(p.lid) === global.cleanId(sender) ||
                normPhone(p.phoneNumber) === senderNum
            );
          }
          if (!isOwner && userObj) {
            const pIds = [userObj.id, userObj.lid, userObj.jid, userObj.phoneNumber]
              .filter(Boolean)
              .map((id) => normPhone(id));
            if (pIds.some((id) => currentOwners.has(id) || (botNum && id === botNum))) {
              isOwner = true;
            }
          }
          const botObj = participants.find(
            (p) =>
              (botNum && (normPhone(p.id) === botNum || normPhone(p.jid) === botNum || normPhone(p.phoneNumber) === botNum)) ||
              (botLid && (normPhone(p.id) === botLid || normPhone(p.lid) === botLid))
          );
          isAdmin = userObj?.admin === 'admin' || userObj?.admin === 'superadmin' || isOwner;
          isBotAdmin = botObj?.admin === 'admin' || botObj?.admin === 'superadmin';
        }

        if (!global.db.chats[chatId]) global.db.chats[chatId] = {};
        const chat = global.db.chats[chatId];
        const settings = global.db.settings;

        const m = {
          ...msg,
          chat: chatId,
          sender,
          isGroup,
          text: textBody,
          message: msgContent,
          reply: (txt, extra = {}) => conn.sendMessage(chatId, { text: txt, ...extra }, { quoted: msg }),
        };

        const ctx = {
          conn,
          chatId,
          sender,
          isGroup,
          isOwner,
          isAdmin,
          isBotAdmin,
          groupMetadata,
          chat,
          settings,
          receivedAt,
        };

        for (const p of plugins) {
          if (typeof p.before === 'function') {
            const stop = await p.before(m, ctx);
            if (stop === true) break;
          }
        }

const prefixes = Array.isArray(global.prefix) ? global.prefix : [global.prefix || '.'];
        const usedPrefix = prefixes.find((p) => textBody.startsWith(p));
        if (!usedPrefix) continue;

        const withoutPrefix = textBody.slice(usedPrefix.length).trim();
        if (!withoutPrefix) continue;

        const [rawCmd, ...args] = withoutPrefix.split(/\s+/);
        const command = rawCmd.toLowerCase();
        const text = args.join(' ');

        if (!isOwner) {
          if (settings.self) continue;
          if (!isGroup && settings.antiprivado) continue;
          if (!isGroup && settings.gconly) continue;
          if (isGroup && settings.pconly) continue;
          if (isGroup && chat.isBanned) continue;
        }

        const plugin = plugins.find((p) => {
          if (Array.isArray(p.command)) return p.command.includes(command);
          if (p.command instanceof RegExp) return p.command.test(command);
          return p.command === command;
        });

        if (!plugin) continue;

        if (plugin.owner && !isOwner) {
          await m.reply('⚠️ Este comando es exclusivo para el propietario.');
          continue;
        }
        if (plugin.group && !isGroup) {
          await m.reply('⚠️ Este comando solo funciona en grupos.');
          continue;
        }
        if (plugin.admin && !isAdmin) {
          await m.reply('⚠️ Este comando es solo para administradores.');
          continue;
        }
        if (plugin.botAdmin && !isBotAdmin) {
          await m.reply('⚠️ Necesito ser administrador para ejecutar este comando.');
          continue;
        }

        if (command !== 'ping') {
          await conn.sendPresenceUpdate('composing', chatId).catch(() => {});
          await new Promise((r) => setTimeout(r, 600 + Math.floor(Math.random() * 600)));
        }

        await plugin.run(m, { ...ctx, args, text, command, usedPrefix });
      } catch (err) {
        console.error('Error procesando mensaje:', err);
      }
    }
  });
}

process.on('uncaughtException', (err) => {
  console.error('Error ignorado:', err?.message || err);
});
process.on('unhandledRejection', (reason) => {
  console.error('Promesa ignorada:', reason?.message || reason);
});

process.on('SIGINT', () => {
  writeDBSync();
  process.exit(0);
});
process.on('SIGTERM', () => {
  writeDBSync();
  process.exit(0);
});

startBot();
