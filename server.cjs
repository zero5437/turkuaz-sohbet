const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const adminTokens = new Set();

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' },
  maxHttpBufferSize: 1e7, // 10MB for image/sticker uploads
  pingInterval: 25000,
  pingTimeout: 120000
});

app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use((req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('Permissions-Policy', 'microphone=*, camera=*, autoplay=*, display-capture=*');
  next();
});
app.use(express.static(path.join(__dirname, 'public'), { etag: false, lastModified: false }));

const DB_FILE = path.join(__dirname, 'db.json');

const DEFAULT_DB = {
  settings: {
    siteName: 'TURKUAZ FM',
    siteSlogan: 'TURKUAZ FM Sesli Sohbet ve Okey Platformu',
    subDomains: 'SESLİ & KAMERALI SOHBET • CANLI OKEY • 7/24 CANLI RADYO',
    radioName: 'TURKUAZ FM',
    radioStreamUrl: 'https://streams.ilovemusic.de/iloveradio1.mp3',
    welcomeSubtitle: '🤍 TURKUAZ FM Sesli Sohbet ve Okey Platformu 🤍',
    guestCooldownSec: 8,
    guestRestrictionText: '4 saat, 2 dakika, 10 saniye',
    showMediaWarning: true,
    mediaWarningText: 'Medya aygıtlarınıza erişim sağlanamadı, kameranızın veya ses aygıtınızın başka programlarca kullanılmadığına emin olun',
    simulatedRoomCount: 0,
    simulatedSiteCount: 0,
    bgStyle: 'bosphorus',
    customBgUrl: '',
    allowGuestMic: true,
    allowGuestCam: true,
    allowGuestPM: true,
    autoKickOnBadWord: true,
    badWords: [
      'küfür', 'amk', 'aq', 'amina', 'amına', 'sik', 'siktir', 'sikik', 'sikeyim',
      'orospu', 'oç', 'oc', 'piç', 'pic', 'yavşak', 'yavsak', 'göt', 'got',
      'pezevenk', 'kahpe', 'kaltak', 'ibne', 'puşt', 'pust', 'yarrak', 'yarram',
      'gerizekalı', 'aptal', 'salak', 'şerefsiz', 'serefsiz', 'haysiyetsiz',
      'reklam.com', 'http://', 'www.baskasite'
    ]
  },
  ranks: {
    root: { id: 'root', name: 'Admin', stars: 1, icon: '👑', color: '#d32f2f', type: 'icon', isAdmin: true, canMod: true, order: 1 },
    owner: { id: 'owner', name: 'Site Sahibi', stars: 1, icon: '👑', color: '#b71c1c', type: 'icon', isAdmin: true, canMod: true, order: 2 },
    superadmin: { id: 'superadmin', name: 'Süper Admin', stars: 1, icon: '👑', color: '#e53935', type: 'icon', isAdmin: true, canMod: true, order: 3 },
    dj: { id: 'dj', name: 'DJ / Yayıncı', stars: 1, icon: '🎙️', color: '#d84315', type: 'icon', isAdmin: false, canMod: true, order: 4 },
    operator: { id: 'operator', name: 'Operatör', stars: 1, icon: '💎', color: '#0284c7', type: 'icon', isAdmin: false, canMod: true, order: 5 },
    vip: { id: 'vip', name: 'VIP', stars: 3, icon: '⭐', color: '#eab308', type: 'icon', isAdmin: false, canMod: false, order: 6 },
    member: { id: 'member', name: 'Üye', stars: 1, color: '#263238', type: 'single', isAdmin: false, canMod: false, order: 7 },
    guest: { id: 'guest', name: 'Misafir', stars: 0, color: '#90a4ae', type: 'none', isAdmin: false, canMod: false, order: 8 }
  },
  rooms: [
    {
      id: 'tek-oturma-odasi',
      name: 'TURKUAZ FM ANA SALON',
      subtitle: '🤍 TURKUAZ FM Sesli Sohbet ve Okey Platformu 🤍',
      password: '',
      capacity: 250,
      userCountBase: 0,
      isLocked: false,
      order: 1
    },
    {
      id: 'tek-fm-canli-yayin',
      name: 'TURKUAZ FM CANLI YAYIN ODASI',
      subtitle: '🎙️ 7/24 Canlı DJ Performans & İstek Hattı',
      password: '',
      capacity: 250,
      userCountBase: 0,
      isLocked: false,
      order: 2
    },
    {
      id: 'dostluk-muhabbet',
      name: 'DOSTLUK & KAHVE KÖŞESİ',
      subtitle: '☕ Seviyeli Sesli ve Kameralı Sohbet Odası',
      password: '',
      capacity: 150,
      userCountBase: 0,
      isLocked: false,
      order: 3
    },
    {
      id: 'oyun-yarisma',
      name: 'CANLI OKEY & YARIŞMA ODASI',
      subtitle: '🎲 4 Kişilik Canlı Okey ve Yarışma Salonu',
      password: '',
      capacity: 150,
      userCountBase: 0,
      isLocked: false,
      order: 4
    },
    {
      id: 'vip-ozel-oda',
      name: 'VIP & YETKİLİ TOPLANTI ODASI',
      subtitle: '👑 Sadece Yetkililer ve VIP Üyeler',
      password: '123',
      capacity: 50,
      userCountBase: 0,
      isLocked: false,
      order: 5
    }
  ],
  presetUsers: [
    {
      id: 'bot-1',
      username: 'Burak',
      roleTitle: 'DJ / Yayıncı',
      rank: 'dj',
      statusText: '🎙️ Canlı Yayındayım',
      avatar: 'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?w=120&auto=format&fit=crop&q=80',
      roomId: 'tek-oturma-odasi',
      handRaised: true,
      onAir: true,
      onMicQueue: false,
      isMobile: false,
      camOn: false,
      micMuted: false,
      password: '123'
    },
    {
      id: 'bot-2',
      username: 'Ebru',
      roleTitle: 'VIP',
      rank: 'vip',
      statusText: '☕ Kahve & Müzik',
      avatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=120&auto=format&fit=crop&q=80',
      roomId: 'tek-oturma-odasi',
      handRaised: true,
      onAir: false,
      onMicQueue: false,
      isMobile: true,
      camOn: false,
      micMuted: false,
      password: '123'
    },
    {
      id: 'bot-3',
      username: 'MertCan',
      roleTitle: 'Süper Admin',
      rank: 'superadmin',
      statusText: '👑 Görev Başında',
      avatar: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=120&auto=format&fit=crop&q=80',
      roomId: 'tek-oturma-odasi',
      handRaised: true,
      onAir: false,
      onMicQueue: false,
      isMobile: false,
      camOn: false,
      micMuted: false,
      password: '123'
    },
    {
      id: 'bot-4',
      username: 'Selin',
      roleTitle: 'Operatör',
      rank: 'operator',
      statusText: '🌸 Huzur Dolu Bir Gece',
      avatar: 'https://images.unsplash.com/photo-1544005313-94ddf0286df2?w=120&auto=format&fit=crop&q=80',
      roomId: 'tek-oturma-odasi',
      handRaised: true,
      onAir: false,
      onMicQueue: false,
      isMobile: true,
      camOn: false,
      micMuted: false,
      password: '123'
    },
    {
      id: 'bot-5',
      username: 'Zeynep',
      roleTitle: 'VIP',
      rank: 'vip',
      statusText: '✨ Sessizce Dinlemede',
      avatar: 'https://images.unsplash.com/photo-1524504388940-b1c1722653e1?w=120&auto=format&fit=crop&q=80',
      roomId: 'tek-oturma-odasi',
      handRaised: true,
      onAir: false,
      onMicQueue: false,
      isMobile: true,
      camOn: true,
      micMuted: true,
      password: '123'
    },
    {
      id: 'bot-6',
      username: 'Emre_34',
      roleTitle: 'Üye',
      rank: 'member',
      statusText: "İstanbul'dan Selamlar",
      avatar: 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=120&auto=format&fit=crop&q=80',
      roomId: 'tek-oturma-odasi',
      handRaised: true,
      onAir: false,
      onMicQueue: false,
      isMobile: true,
      camOn: false,
      micMuted: false,
      password: '123'
    },
    {
      id: 'bot-7',
      username: 'Melisa',
      roleTitle: 'DJ / Yayıncı',
      rank: 'dj',
      statusText: '🎶 İstek Parçalarınız Alınır',
      avatar: 'https://images.unsplash.com/photo-1517841905240-472988babdf9?w=120&auto=format&fit=crop&q=80',
      roomId: 'tek-oturma-odasi',
      handRaised: true,
      onAir: true,
      onMicQueue: false,
      isMobile: false,
      camOn: false,
      micMuted: false,
      password: '123'
    },
    {
      id: 'bot-8',
      username: 'Gökhan',
      roleTitle: 'Operatör',
      rank: 'operator',
      statusText: 'Dosta Selam Olsun',
      avatar: 'https://images.unsplash.com/photo-1492562080023-ab3db95bfbce?w=120&auto=format&fit=crop&q=80',
      roomId: 'tek-oturma-odasi',
      handRaised: true,
      onAir: false,
      onMicQueue: false,
      isMobile: false,
      camOn: false,
      micMuted: false,
      password: '123'
    },
    {
      id: 'bot-9',
      username: 'Damla',
      roleTitle: 'Üye',
      rank: 'member',
      statusText: '🌙 Geceye Bir Şarkı Bırak',
      avatar: 'https://images.unsplash.com/photo-1529626455594-4ff0802cfb7e?w=120&auto=format&fit=crop&q=80',
      roomId: 'tek-oturma-odasi',
      handRaised: false,
      onAir: false,
      onMicQueue: false,
      isMobile: true,
      camOn: false,
      micMuted: false,
      password: '123'
    },
    {
      id: 'bot-10',
      username: 'Serkan',
      roleTitle: 'VIP',
      rank: 'vip',
      statusText: 'Keyifli Sohbetler',
      avatar: 'https://images.unsplash.com/photo-1519085360753-af0119f7cbe7?w=120&auto=format&fit=crop&q=80',
      roomId: 'tek-oturma-odasi',
      handRaised: true,
      onAir: false,
      onMicQueue: false,
      isMobile: true,
      camOn: false,
      micMuted: false,
      password: '123'
    },
    {
      id: 'bot-11',
      username: 'Gizem',
      roleTitle: 'Operatör',
      rank: 'operator',
      statusText: '🦋 Kendi Dünyasında',
      avatar: 'https://images.unsplash.com/photo-1531746020798-e6953c6e8e04?w=120&auto=format&fit=crop&q=80',
      roomId: 'tek-oturma-odasi',
      handRaised: true,
      onAir: false,
      onMicQueue: false,
      isMobile: false,
      camOn: false,
      micMuted: false,
      password: '123'
    },
    {
      id: 'bot-12',
      username: 'Onur',
      roleTitle: 'Üye',
      rank: 'member',
      statusText: 'Yorgun...',
      avatar: 'https://images.unsplash.com/photo-1506794778202-cad84cf45f1d?w=120&auto=format&fit=crop&q=80',
      roomId: 'tek-oturma-odasi',
      handRaised: false,
      onAir: false,
      onMicQueue: false,
      isMobile: true,
      camOn: false,
      micMuted: false,
      password: '123'
    },
    {
      id: 'bot-13',
      username: 'Büşra',
      roleTitle: 'VIP',
      rank: 'vip',
      statusText: '🤍 Hoşgeldiniz',
      avatar: 'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=120&auto=format&fit=crop&q=80',
      roomId: 'tek-oturma-odasi',
      handRaised: true,
      onAir: false,
      onMicQueue: false,
      isMobile: true,
      camOn: false,
      micMuted: false,
      password: '123'
    },
    {
      id: 'bot-14',
      username: 'Kaan',
      roleTitle: 'DJ / Yayıncı',
      rank: 'dj',
      statusText: '🎧 Gece Vardiyası Yayında',
      avatar: 'https://images.unsplash.com/photo-1488161628813-04466f872be2?w=120&auto=format&fit=crop&q=80',
      roomId: 'tek-oturma-odasi',
      handRaised: true,
      onAir: false,
      onMicQueue: false,
      isMobile: false,
      camOn: false,
      micMuted: false,
      password: '123'
    },
    {
      id: 'bot-15',
      username: 'Ceren',
      roleTitle: 'Üye',
      rank: 'member',
      statusText: 'Çay Molası 🫖',
      avatar: 'https://images.unsplash.com/photo-1502823403499-6ccfcf4fb453?w=120&auto=format&fit=crop&q=80',
      roomId: 'tek-oturma-odasi',
      handRaised: true,
      onAir: false,
      onMicQueue: false,
      isMobile: true,
      camOn: false,
      micMuted: false,
      password: '123'
    },
    {
      id: 'bot-16',
      username: 'Tolga',
      roleTitle: 'Operatör',
      rank: 'operator',
      statusText: 'Sohbetin Tadını Çıkarın',
      avatar: 'https://images.unsplash.com/photo-1463453091185-61582044d556?w=120&auto=format&fit=crop&q=80',
      roomId: 'tek-oturma-odasi',
      handRaised: true,
      onAir: false,
      onMicQueue: false,
      isMobile: false,
      camOn: false,
      micMuted: false,
      password: '123'
    },
    {
      id: 'bot-17',
      username: 'Aslıhan',
      roleTitle: 'Süper Admin',
      rank: 'superadmin',
      statusText: '🌹 Seviyeli Sohbetler',
      avatar: 'https://images.unsplash.com/photo-1534751516642-a1af1ef26a56?w=120&auto=format&fit=crop&q=80',
      roomId: 'tek-oturma-odasi',
      handRaised: true,
      onAir: false,
      onMicQueue: false,
      isMobile: true,
      camOn: false,
      micMuted: false,
      password: '123'
    },
    {
      id: 'bot-18',
      username: 'Hakan',
      roleTitle: 'Misafir',
      rank: 'guest',
      statusText: 'Misafir',
      avatar: 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=120&auto=format&fit=crop&q=80',
      isDefaultGuestAvatar: true,
      roomId: 'tek-oturma-odasi',
      handRaised: true,
      onAir: false,
      onMicQueue: false,
      isMobile: false,
      camOn: false,
      micMuted: false,
      password: ''
    },
    {
      id: 'bot-19',
      username: 'Derya',
      roleTitle: 'VIP',
      rank: 'vip',
      statusText: '🎵 Müzik Ruhun Gıdasıdır',
      avatar: 'https://images.unsplash.com/photo-1524250502761-1ac6f2e30d43?w=120&auto=format&fit=crop&q=80',
      roomId: 'tek-oturma-odasi',
      handRaised: true,
      onAir: false,
      onMicQueue: false,
      isMobile: true,
      camOn: true,
      micMuted: true,
      password: '123'
    },
    {
      id: 'bot-20',
      username: 'Yusuf',
      roleTitle: 'Üye',
      rank: 'member',
      statusText: "Ankara'dan Selamlar",
      avatar: 'https://images.unsplash.com/photo-1522075469751-3a6694fb2f61?w=120&auto=format&fit=crop&q=80',
      roomId: 'tek-oturma-odasi',
      handRaised: true,
      onAir: false,
      onMicQueue: false,
      isMobile: false,
      camOn: false,
      micMuted: false,
      password: '123'
    },
    {
      id: 'bot-21',
      username: 'Tuğba',
      roleTitle: 'Operatör',
      rank: 'operator',
      statusText: '💫 Hayaller & Gerçekler',
      avatar: 'https://images.unsplash.com/photo-1519699047748-de8e457a634e?w=120&auto=format&fit=crop&q=80',
      roomId: 'tek-oturma-odasi',
      handRaised: true,
      onAir: false,
      onMicQueue: false,
      isMobile: true,
      camOn: false,
      micMuted: false,
      password: '123'
    },
    {
      id: 'bot-22',
      username: 'Murat',
      roleTitle: 'VIP',
      rank: 'vip',
      statusText: 'İyi Akşamlar Türkiye',
      avatar: 'https://images.unsplash.com/photo-1501196354995-cbb51c65aaea?w=120&auto=format&fit=crop&q=80',
      roomId: 'tek-oturma-odasi',
      handRaised: false,
      onAir: false,
      onMicQueue: false,
      isMobile: true,
      camOn: false,
      micMuted: false,
      password: '123'
    },
    {
      id: 'bot-23',
      username: 'ElifSu',
      roleTitle: 'Üye',
      rank: 'member',
      statusText: '🌸 Gülümse',
      avatar: 'https://images.unsplash.com/photo-1508214751196-bcfd4ca60f91?w=120&auto=format&fit=crop&q=80',
      roomId: 'tek-oturma-odasi',
      handRaised: true,
      onAir: false,
      onMicQueue: false,
      isMobile: true,
      camOn: false,
      micMuted: false,
      password: '123'
    },
    {
      id: 'bot-24',
      username: 'Barış',
      roleTitle: 'Üye',
      rank: 'member',
      statusText: '🎸 Akustik Geceler',
      avatar: 'https://images.unsplash.com/photo-1499996860823-5214fcc65f8f?w=120&auto=format&fit=crop&q=80',
      roomId: 'tek-oturma-odasi',
      handRaised: true,
      onAir: false,
      onMicQueue: false,
      isMobile: false,
      camOn: false,
      micMuted: false,
      password: '123'
    },
    {
      id: 'bot-25',
      username: 'Sibel',
      roleTitle: 'VIP',
      rank: 'vip',
      statusText: '☕ Kahve Kokusu',
      avatar: 'https://images.unsplash.com/photo-1487412720507-e7ab37603c6f?w=120&auto=format&fit=crop&q=80',
      roomId: 'tek-oturma-odasi',
      handRaised: true,
      onAir: false,
      onMicQueue: false,
      isMobile: true,
      camOn: false,
      micMuted: false,
      password: '123'
    },
    {
      id: 'bot-26',
      username: 'Oğuzhan',
      roleTitle: 'Süper Admin',
      rank: 'superadmin',
      statusText: '⚡ Sistem & Güvenlik',
      avatar: 'https://images.unsplash.com/photo-1472099645785-5658abf4ff4e?w=120&auto=format&fit=crop&q=80',
      roomId: 'tek-oturma-odasi',
      handRaised: true,
      onAir: false,
      onMicQueue: false,
      isMobile: false,
      camOn: false,
      micMuted: false,
      password: '123'
    },
    {
      id: 'bot-27',
      username: 'Nazlı',
      roleTitle: 'Misafir',
      rank: 'guest',
      statusText: 'Misafir',
      avatar: 'https://images.unsplash.com/photo-1517365830460-955ce3ccd263?w=120&auto=format&fit=crop&q=80',
      roomId: 'tek-oturma-odasi',
      handRaised: false,
      onAir: false,
      onMicQueue: false,
      isMobile: true,
      camOn: false,
      micMuted: false,
      password: ''
    },
    {
      id: 'bot-28',
      username: 'Volkan',
      roleTitle: 'Operatör',
      rank: 'operator',
      statusText: '🔥 Dost Meclisi',
      avatar: 'https://images.unsplash.com/photo-1513956589380-bad6acb9b9d4?w=120&auto=format&fit=crop&q=80',
      roomId: 'tek-oturma-odasi',
      handRaised: true,
      onAir: false,
      onMicQueue: false,
      isMobile: false,
      camOn: false,
      micMuted: false,
      password: '123'
    },
    {
      id: 'bot-29',
      username: 'Pınar',
      roleTitle: 'Üye',
      rank: 'member',
      statusText: "İzmir'den Selam 🌊",
      avatar: 'https://images.unsplash.com/photo-1520813792240-56fc4a3765a7?w=120&auto=format&fit=crop&q=80',
      roomId: 'tek-oturma-odasi',
      handRaised: true,
      onAir: false,
      onMicQueue: false,
      isMobile: true,
      camOn: false,
      micMuted: false,
      password: '123'
    },
    {
      id: 'bot-30',
      username: 'Sinan',
      roleTitle: 'Misafir',
      rank: 'guest',
      statusText: 'Misafir',
      avatar: 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=120&auto=format&fit=crop&q=80',
      isDefaultGuestAvatar: true,
      roomId: 'tek-oturma-odasi',
      handRaised: true,
      onAir: false,
      onMicQueue: false,
      isMobile: false,
      camOn: false,
      micMuted: false,
      password: ''
    }
  ],
  rootProfile: {
    id: 'u-root',
    username: 'ZERO',
    roleTitle: 'Admin',
    rank: 'root',
    statusText: 'Sistem Yöneticisi',
    avatar: 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=120&auto=format&fit=crop&q=80',
    isRootBadge: true,
    roomId: 'tek-oturma-odasi',
    handRaised: false,
    onAir: false,
    isMobile: false,
    camOn: false,
    micMuted: false,
    onMicQueue: false
  },
  bans: [],
  logs: [
    { id: 'l1', time: '22:01:10', actor: 'Root', action: 'Sistem sıfırlandı ve başlatıldı.' }
  ],
  userBios: {
    'u-root': {
      cover: 'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=1200&auto=format&fit=crop&q=80',
      bio: '👑 TURKUAZ FM Kurucu & Sistem Yöneticisi — Seviyeli sohbet ve dostluğun adresi.',
      city: 'İstanbul',
      joinDate: 'Kasım 2026'
    },
    'bot-1': {
      cover: 'https://images.unsplash.com/photo-1470225620780-dba8ba36b745?w=1200&auto=format&fit=crop&q=80',
      bio: '🎙️ TURKUAZ FM Canlı Yayın DJ\'i. Müzik ruhun gıdasıdır, isteklerinizi bekliyorum!',
      city: 'İstanbul',
      joinDate: 'Kasım 2026'
    },
    'bot-2': {
      cover: 'https://images.unsplash.com/photo-1501339847302-ac426a4a7cbb?w=1200&auto=format&fit=crop&q=80',
      bio: '☕ Bir fincan kahve, güzel bir şarkı ve samimi dostlar...',
      city: 'İzmir',
      joinDate: 'Kasım 2026'
    },
    'bot-4': {
      cover: 'https://images.unsplash.com/photo-1507525428034-b723cf961d3e?w=1200&auto=format&fit=crop&q=80',
      bio: '🌸 Huzur dolu geceler, keyifli muhabbetler dilerim.',
      city: 'Antalya',
      joinDate: 'Kasım 2026'
    }
  },
  wallPosts: [
    {
      id: 'wp-1',
      wallOwnerId: 'u-root',
      authorId: 'u-root',
      authorName: 'ZERO',
      authorAvatar: 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=120&auto=format&fit=crop&q=80',
      authorRank: 'root',
      mood: '👑 Duyuru',
      text: 'TURKUAZ FM Sesli Sohbet ve Okey Platformumuz yenilenen yüzüyle, canlı okey salonu, 7/24 radyosu ve üye profil duvarlarıyla yayında! Herkese keyifli sohbetler dilerim. 🤍🎲🎙️',
      image: 'https://images.unsplash.com/photo-1511632765486-a01980e01a18?w=900&auto=format&fit=crop&q=80',
      time: 'Bugün 21:30',
      likes: ['bot-1', 'bot-2', 'bot-3', 'bot-4', 'bot-5', 'bot-7'],
      comments: [
        {
          id: 'c-1',
          authorName: 'Ebru',
          authorAvatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=120&auto=format&fit=crop&q=80',
          text: 'Hayırlı olsun, ortam harika olmuş! 🌸👏',
          time: '21:32'
        },
        {
          id: 'c-2',
          authorName: 'Burak',
          authorAvatar: 'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?w=120&auto=format&fit=crop&q=80',
          text: 'Eline emeğine sağlık, TURKUAZ FM yayındayız! 🎙️🔥',
          time: '21:35'
        }
      ]
    },
    {
      id: 'wp-2',
      wallOwnerId: 'bot-2',
      authorId: 'bot-2',
      authorName: 'Ebru',
      authorAvatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=120&auto=format&fit=crop&q=80',
      authorRank: 'vip',
      mood: '☕ Kahve Keyfi',
      text: 'Gece kahvesi ve TURKUAZ FM eşliğinde güzel bir akşam... Okey masasına 4. arıyoruz bekleriz 😊☕🎲',
      image: 'https://images.unsplash.com/photo-1495474472287-4d71bcdd2085?w=900&auto=format&fit=crop&q=80',
      time: 'Bugün 21:45',
      likes: ['u-root', 'bot-1', 'bot-4', 'bot-10'],
      comments: [
        {
          id: 'c-3',
          authorName: 'Selin',
          authorAvatar: 'https://images.unsplash.com/photo-1544005313-94ddf0286df2?w=120&auto=format&fit=crop&q=80',
          text: 'Afiyet olsun canım, geliyorum hemen masaya 🤍',
          time: '21:47'
        }
      ]
    },
    {
      id: 'wp-3',
      wallOwnerId: 'bot-1',
      authorId: 'bot-1',
      authorName: 'Burak',
      authorAvatar: 'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?w=120&auto=format&fit=crop&q=80',
      authorRank: 'dj',
      mood: '🎧 Canlı Yayında',
      text: 'Stüdyodan herkese selamlar! Bu gece en sevdiğiniz parçaları TURKUAZ FM ailesi için çalıyoruz. Duvarıma istek parçalarınızı yazabilirsiniz 🎙️🎶',
      image: 'https://images.unsplash.com/photo-1598488035139-bdbb2231ce04?w=900&auto=format&fit=crop&q=80',
      time: 'Bugün 22:00',
      likes: ['u-root', 'bot-2', 'bot-7', 'bot-14'],
      comments: []
    },
    {
      id: 'wp-4',
      wallOwnerId: 'bot-4',
      authorId: 'bot-4',
      authorName: 'Selin',
      authorAvatar: 'https://images.unsplash.com/photo-1544005313-94ddf0286df2?w=120&auto=format&fit=crop&q=80',
      authorRank: 'operator',
      mood: '🌙 Gece Modu',
      text: 'Güzel insanlarla güzel sohbetler... İyi ki varsınız TURKUAZ FM ailesi 🌸✨',
      image: 'https://images.unsplash.com/photo-1507525428034-b723cf961d3e?w=900&auto=format&fit=crop&q=80',
      time: 'Bugün 22:10',
      likes: ['bot-2', 'bot-3', 'bot-5'],
      comments: []
    }
  ]
};

function loadDB() {
  try {
    if (fs.existsSync(DB_FILE)) {
      const raw = fs.readFileSync(DB_FILE, 'utf-8');
      return JSON.parse(raw);
    }
  } catch (e) {
    console.error('DB okuma hatası:', e);
  }
  fs.writeFileSync(DB_FILE, JSON.stringify(DEFAULT_DB, null, 2), 'utf-8');
  return JSON.parse(JSON.stringify(DEFAULT_DB));
}

function saveDB() {
  try {
    fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2), 'utf-8');
  } catch (e) {
    console.error('DB kaydetme hatası:', e);
  }
}

let db = loadDB();

// Initial room messages (clean, no fake demo messages)
const roomMessages = {
  'tek-oturma-odasi': []
};

// Active socket users map: socketId -> userObj
const activeSockets = new Map();

// ==================== CANLI OKEY 106 TAŞ MOTORU ====================
const okeyTables = new Map();

function createOkeyDeck() {
  const colors = ['red', 'black', 'blue', 'yellow'];
  const deck = [];
  let uid = 1;
  for (let copy = 0; copy < 2; copy++) {
    for (const color of colors) {
      for (let num = 1; num <= 13; num++) {
        deck.push({ uid: 't-' + (uid++), color, num, isFake: false });
      }
    }
  }
  deck.push({ uid: 't-' + (uid++), color: 'fake', num: 0, isFake: true });
  deck.push({ uid: 't-' + (uid++), color: 'fake', num: 0, isFake: true });

  // Fisher-Yates shuffle
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

function initDemoOkeyTables() {
  const t1 = {
    id: 'masa-1',
    name: 'TURKUAZ FM #1 — Dostluk Masası',
    roomId: 'tek-oturma-odasi',
    createdBy: 'Burak',
    targetScore: 10,
    isPaired: false,
    status: 'waiting', // 'waiting' | 'playing' | 'finished'
    seats: [
      { id: 'bot-1', username: 'Burak', avatar: 'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?w=120&auto=format&fit=crop&q=80', isBot: true, score: 0 },
      { id: 'bot-2', username: 'Ebru', avatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=120&auto=format&fit=crop&q=80', isBot: true, score: 0 },
      { id: 'bot-4', username: 'Selin', avatar: 'https://images.unsplash.com/photo-1544005313-94ddf0286df2?w=120&auto=format&fit=crop&q=80', isBot: true, score: 0 },
      null
    ],
    hands: [[], [], [], []],
    discards: [[], [], [], []],
    deck: [],
    indicator: null,
    okeyTile: null,
    turnSeat: 0,
    turnPhase: 'discard', // 'draw' | 'discard'
    winner: null,
    chat: [
      { sender: 'Burak', text: '4. oyuncuyu bekliyoruz, buyurun masaya! 🎲', time: '22:05' }
    ]
  };

  const t2 = {
    id: 'masa-2',
    name: 'VIP & Yetkili Okey Masası #2',
    roomId: 'tek-oturma-odasi',
    createdBy: 'MertCan',
    targetScore: 20,
    isPaired: true,
    status: 'waiting',
    seats: [
      { id: 'bot-3', username: 'MertCan', avatar: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=120&auto=format&fit=crop&q=80', isBot: true, score: 0 },
      { id: 'bot-5', username: 'Zeynep', avatar: 'https://images.unsplash.com/photo-1524504388940-b1c1722653e1?w=120&auto=format&fit=crop&q=80', isBot: true, score: 0 },
      null,
      null
    ],
    hands: [[], [], [], []],
    discards: [[], [], [], []],
    deck: [],
    indicator: null,
    okeyTile: null,
    turnSeat: 0,
    turnPhase: 'discard',
    winner: null,
    chat: [
      { sender: 'MertCan', text: 'Eşli okey oynamak isteyen gelsin 🫖', time: '22:06' }
    ]
  };

  okeyTables.set(t1.id, t1);
  okeyTables.set(t2.id, t2);
}

initDemoOkeyTables();

function getPublicTablesList() {
  return Array.from(okeyTables.values()).map(t => ({
    id: t.id,
    name: t.name,
    roomId: t.roomId,
    createdBy: t.createdBy,
    targetScore: t.targetScore,
    isPaired: t.isPaired,
    status: t.status,
    seats: t.seats,
    playerCount: t.seats.filter(Boolean).length
  }));
}

function serializeTableForUser(table, userId) {
  return {
    id: table.id,
    name: table.name,
    roomId: table.roomId,
    createdBy: table.createdBy,
    targetScore: table.targetScore,
    isPaired: table.isPaired,
    status: table.status,
    seats: table.seats,
    discards: table.discards,
    deckCount: table.deck.length,
    indicator: table.indicator,
    okeyTile: table.okeyTile,
    turnSeat: table.turnSeat,
    turnPhase: table.turnPhase,
    winner: table.winner,
    chat: table.chat,
    handCounts: table.hands.map(h => h.length),
    mySeatIndex: table.seats.findIndex(s => s && s.id === userId),
    myHand: (() => {
      const idx = table.seats.findIndex(s => s && s.id === userId);
      return idx !== -1 ? table.hands[idx] : [];
    })()
  };
}

function broadcastTableState(table) {
  for (const [sockId, u] of activeSockets.entries()) {
    io.to(sockId).emit('okey:table_state', serializeTableForUser(table, u.id));
  }
  io.emit('okey:tables_list', getPublicTablesList());
}

function startOkeyGameOnTable(table) {
  let deck = createOkeyDeck();
  // Pick a non-fake indicator tile
  let indIdx = deck.findIndex(t => !t.isFake);
  const indicator = deck.splice(indIdx, 1)[0];
  const okeyNum = (indicator.num % 13) + 1;
  const okeyTile = { color: indicator.color, num: okeyNum };

  // Mark okey and fake okey values on tiles
  deck = deck.map(t => ({
    ...t,
    isOkey: !t.isFake && t.color === okeyTile.color && t.num === okeyTile.num,
    effectiveColor: t.isFake ? okeyTile.color : t.color,
    effectiveNum: t.isFake ? okeyTile.num : t.num
  }));

  // Seat 0 (or first non-bot seat) starts with 15 tiles, others get 14
  const humanSeat = table.seats.findIndex(s => s && !s.isBot);
  const starterSeat = humanSeat !== -1 ? humanSeat : 0;

  table.hands = [[], [], [], []];
  table.discards = [[], [], [], []];
  for (let s = 0; s < 4; s++) {
    const count = s === starterSeat ? 15 : 14;
    table.hands[s] = deck.splice(0, count);
  }

  table.deck = deck;
  table.indicator = indicator;
  table.okeyTile = okeyTile;
  table.turnSeat = starterSeat;
  table.turnPhase = 'discard'; // Starter already has 15 tiles, so they discard first
  table.status = 'playing';
  table.winner = null;

  broadcastTableState(table);
  scheduleBotTurnIfNeeded(table);
}

function scheduleBotTurnIfNeeded(table) {
  if (table.status !== 'playing') return;
  const currentSeatObj = table.seats[table.turnSeat];
  if (!currentSeatObj || !currentSeatObj.isBot) return;

  setTimeout(() => {
    if (table.status !== 'playing') return;
    const seatIdx = table.turnSeat;
    const bot = table.seats[seatIdx];
    if (!bot || !bot.isBot) return;

    // Helper: score how useful a tile is in the bot's hand (human-like Okey thinking)
    const scoreTileInHand = (tile, handArr) => {
      if (tile.isOkey || tile.isFakeOkey) return 10;
      let score = 0;
      for (const other of handArr) {
        if (other.uid === tile.uid) continue;
        if (other.color === tile.color && Math.abs(other.num - tile.num) === 1) score += 3;
        else if (other.color === tile.color && Math.abs(other.num - tile.num) === 2) score += 1;
        else if (other.num === tile.num && other.color !== tile.color) score += 3;
      }
      return score;
    };

    // 1. Bot thinks whether to take left discard or draw from deck
    if (table.turnPhase === 'draw') {
      const leftSeat = (seatIdx + 3) % 4;
      const leftDiscards = table.discards[leftSeat];
      const topLeft = leftDiscards.length > 0 ? leftDiscards[leftDiscards.length - 1] : null;
      if (topLeft && scoreTileInHand(topLeft, table.hands[seatIdx]) >= 3) {
        const taken = leftDiscards.pop();
        table.hands[seatIdx].push(taken);
      } else if (table.deck.length > 0) {
        const drawn = table.deck.pop();
        table.hands[seatIdx].push(drawn);
      } else {
        table.status = 'waiting';
        table.chat.push({
          sender: 'Sistem',
          text: 'Ortada taş bitti! El berabere tamamlandı, yeni el başlatabilirsiniz.',
          time: new Date().toTimeString().slice(0, 5)
        });
        broadcastTableState(table);
        return;
      }
      table.turnPhase = 'discard';
    }

    // 2. Bot discards the least useful non-okey tile
    const hand = table.hands[seatIdx];
    if (hand.length > 0) {
      let worstIdx = -1;
      let worstScore = Infinity;
      for (let i = 0; i < hand.length; i++) {
        if (hand[i].isOkey) continue;
        const sc = scoreTileInHand(hand[i], hand);
        if (sc < worstScore) {
          worstScore = sc;
          worstIdx = i;
        }
      }
      if (worstIdx === -1) worstIdx = 0;
      const discarded = hand.splice(worstIdx, 1)[0];
      table.discards[seatIdx].push(discarded);
    }

    // 3. Check if Bot completed a winning hand (realistic pace: never early in the round!)
    const strongTiles = hand.filter(t => scoreTileInHand(t, hand) >= 6).length;
    const botCanWin =
      (table.deck.length <= 22 && strongTiles >= 13 && Math.random() < 0.2) ||
      (table.deck.length <= 8 && strongTiles >= 11 && Math.random() < 0.35);

    if (botCanWin) {
      table.status = 'finished';
      table.winner = bot.username;
      table.chat.push({
        sender: '🏆 Sistem',
        text: `🏆 ${bot.username} elini açtı ve oyunu kazandı!`,
        time: new Date().toTimeString().slice(0, 5)
      });
      broadcastTableState(table);
      io.emit('okey:round_finished', { tableId: table.id, winnerName: bot.username });
      return;
    }

    // Advance turn counter-clockwise (0 -> 1 -> 2 -> 3 -> 0)
    table.turnSeat = (seatIdx + 1) % 4;
    table.turnPhase = 'draw';
    broadcastTableState(table);
    scheduleBotTurnIfNeeded(table);
  }, 1150);
}

// ==================== LEVEL & POINTS ENGINE (1-100: 300 puan, 100+: 3000 puan) ====================
function ensureLevelDB() {
  if (!db.userPoints || typeof db.userPoints !== 'object') {
    db.userPoints = {};
  }
}

function calculateLevelInfo(totalPoints = 0) {
  const pts = Math.max(0, Math.floor(Number(totalPoints) || 0));
  const FAST_STEP = 300;
  const HIGH_STEP = 3000;
  const LEVEL_100_POINTS = 99 * FAST_STEP; // 29700 puan -> Seviye 100

  if (pts < LEVEL_100_POINTS) {
    const level = Math.floor(pts / FAST_STEP) + 1;
    const currentInLevel = pts % FAST_STEP;
    return { level, points: pts, currentInLevel, neededForNext: FAST_STEP };
  }
  const extra = pts - LEVEL_100_POINTS;
  const level = 100 + Math.floor(extra / HIGH_STEP);
  const currentInLevel = extra % HIGH_STEP;
  return { level, points: pts, currentInLevel, neededForNext: HIGH_STEP };
}

function getUserLevelInfo(userId) {
  ensureLevelDB();
  return calculateLevelInfo(db.userPoints[userId] || 0);
}

function awardUserPoints(userId, deltaPoints) {
  if (!userId || !deltaPoints) return null;
  ensureLevelDB();
  const prevPts = db.userPoints[userId] || 0;
  const prevInfo = calculateLevelInfo(prevPts);
  const nextPts = prevPts + deltaPoints;
  db.userPoints[userId] = nextPts;
  const nextInfo = calculateLevelInfo(nextPts);
  saveDB();

  for (const [sid, u] of activeSockets.entries()) {
    if (u.id === userId) {
      Object.assign(u, nextInfo);
      io.to(sid).emit('self:updated', u);
      if (nextInfo.level > prevInfo.level) {
        io.to(sid).emit('toast:success', `🎉 Tebrikler! Seviye ${nextInfo.level} oldunuz! (${nextInfo.points} Puan)`);
      }
    }
  }
  return nextInfo;
}

// Çevrimiçi kalma puanı: Her 2 dakikada +5 puan (2 saatte 300 puan = 1 seviye)
setInterval(() => {
  if (activeSockets.size === 0) return;
  const rewardedIds = new Set();
  for (const u of activeSockets.values()) {
    if (u && u.id && !rewardedIds.has(u.id)) {
      rewardedIds.add(u.id);
      awardUserPoints(u.id, 5);
    }
  }
  if (rewardedIds.size > 0) {
    io.emit('state:users', getAllUsers());
  }
}, 2 * 60 * 1000);

function isProtectedRank(rank) {
  return rank === 'root' || rank === 'owner';
}

function isStaffRank(rank) {
  return ['root', 'owner', 'superadmin', 'dj', 'operator'].includes(rank);
}

function ensureBlockDB() {
  if (!db.userBlocks || typeof db.userBlocks !== 'object') {
    db.userBlocks = {};
  }
}

function getUserBlockedList(userId) {
  ensureBlockDB();
  return Array.isArray(db.userBlocks[userId]) ? db.userBlocks[userId] : [];
}

function isBlockedBy(blockerId, targetId) {
  return getUserBlockedList(blockerId).includes(targetId);
}

// Helper to get ONLY currently online/connected users
// 10 Permanent Active Bot Users (always online in main room, never drop)
const PERMANENT_ROOM_BOTS = [
  { id: 'bot-u1', username: 'ElifSu', roleTitle: 'Üye', rank: 'member', statusText: '🎵 Turkuaz FM Dinliyor', avatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=120&auto=format&fit=crop&q=80', roomId: 'tek-oturma-odasi', isMobile: true, isBot: true },
  { id: 'bot-u2', username: 'Emre_34', roleTitle: 'VIP', rank: 'vip', statusText: '☕ Kahve Molası', avatar: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=120&auto=format&fit=crop&q=80', roomId: 'tek-oturma-odasi', isMobile: false, isBot: true },
  { id: 'bot-u3', username: 'Melisa', roleTitle: 'Üye', rank: 'member', statusText: '🤍 Keyifli Sohbetler', avatar: 'https://images.unsplash.com/photo-1544005313-94ddf0286df2?w=120&auto=format&fit=crop&q=80', roomId: 'tek-oturma-odasi', isMobile: true, isBot: true },
  { id: 'bot-u4', username: 'KaanTR', roleTitle: 'Üye', rank: 'member', statusText: '🎧 Müzik Zamanı', avatar: 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=120&auto=format&fit=crop&q=80', roomId: 'tek-oturma-odasi', isMobile: false, isBot: true },
  { id: 'bot-u5', username: 'Selinay', roleTitle: 'VIP', rank: 'vip', statusText: '🌸 Hoşgeldiniz', avatar: 'https://images.unsplash.com/photo-1524504388940-b1c1722653e1?w=120&auto=format&fit=crop&q=80', roomId: 'tek-oturma-odasi', isMobile: true, isBot: true },
  { id: 'bot-u6', username: 'BurakCan', roleTitle: 'Üye', rank: 'member', statusText: '📻 Canlı Yayında', avatar: 'https://images.unsplash.com/photo-1506794778202-cad84cf45f1d?w=120&auto=format&fit=crop&q=80', roomId: 'tek-oturma-odasi', isMobile: false, isBot: true },
  { id: 'bot-u7', username: 'ZeynepNaz', roleTitle: 'Üye', rank: 'member', statusText: '✨ İyi Akşamlar', avatar: 'https://images.unsplash.com/photo-1517841905240-472988babdf9?w=120&auto=format&fit=crop&q=80', roomId: 'tek-oturma-odasi', isMobile: true, isBot: true },
  { id: 'bot-u8', username: 'MertYlmz', roleTitle: 'Üye', rank: 'member', statusText: '🎶 Harika Parçalar', avatar: 'https://images.unsplash.com/photo-1539571696357-5a69c17a67c6?w=120&auto=format&fit=crop&q=80', roomId: 'tek-oturma-odasi', isMobile: true, isBot: true },
  { id: 'bot-u9', username: 'Derya_06', roleTitle: 'VIP', rank: 'vip', statusText: '💎 Turkuaz Ailesi', avatar: 'https://images.unsplash.com/photo-1529626455594-4ff0802cfb7e?w=120&auto=format&fit=crop&q=80', roomId: 'tek-oturma-odasi', isMobile: false, isBot: true },
  { id: 'bot-u10', username: 'Hakan35', roleTitle: 'Üye', rank: 'member', statusText: '🎙️ Dinliyorum', avatar: 'https://images.unsplash.com/photo-1492562080023-ab3db95bfbce?w=120&auto=format&fit=crop&q=80', roomId: 'tek-oturma-odasi', isMobile: true, isBot: true }
];

function getAllUsers() {
  const map = new Map();
  for (const bot of PERMANENT_ROOM_BOTS) {
    map.set(bot.id, { ...bot, ...getUserLevelInfo(bot.id), isOnline: true });
  }
  for (const [sockId, u] of activeSockets.entries()) {
    map.set(u.id, { ...u, ...getUserLevelInfo(u.id), socketId: sockId, isOnline: true });
  }
  return Array.from(map.values());
}

function emitRoomJoinAnnouncement(roomId, username) {
  if (!roomId || !username) return;
  const now = new Date();
  const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  io.to(roomId).emit('chat:new_message', {
    id: 'sys-join-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5),
    type: 'system',
    text: `🟢 ${username} odaya giriş yaptı.`,
    time
  });
}

// Active typing users / live mic users per room (bottom-left chips like [••• Kullanıcı])
function getRoomSpeakers(roomId) {
  const realConnected = Array.from(activeSockets.values()).filter(
    u => u.roomId === roomId && (u.isTyping || u.onMicQueue)
  );
  return realConnected.map(u => ({
    id: u.id,
    username: u.username,
    avatar: u.avatar,
    isTyping: Boolean(u.isTyping),
    onMicQueue: Boolean(u.onMicQueue),
    camOn: u.camOn,
    micMuted: u.micMuted
  }));
}

function addAdminLog(actor, action) {
  const now = new Date();
  const timeStr = now.toTimeString().split(' ')[0];
  db.logs.unshift({
    id: 'log-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
    time: timeStr,
    actor,
    action
  });
  if (db.logs.length > 100) db.logs = db.logs.slice(0, 100);
  saveDB();
  io.emit('admin:logs', db.logs);
}

// ==================== OTOMATİK KÜFÜR & REKLAM FİLTRESİ + ODADAN ATMA MOTORU ====================
const BUILTIN_PROFANITY_LIST = [
  'küfür', 'amk', 'a.m.k', 'amina', 'amına', 'amcık', 'amcik', 'siktir', 'sikeyim',
  'sikik', 'sikerim', 'orospu', 'o.ç', 'piç', 'yavşak', 'yavsak', 'pezevenk',
  'kahpe', 'kaltak', 'ibne', 'puşt', 'yarrak', 'yarram', 'şerefsiz', 'serefsiz',
  'götveren', 'gotveren', 'ananı', 'anani', 'bacını', 'bacini'
];

function findMatchedBadWord(rawText) {
  if (!rawText) return null;
  const lower = rawText.toLowerCase().trim();
  const combinedList = [
    ...BUILTIN_PROFANITY_LIST,
    ...((db.settings && db.settings.badWords) || [])
  ]
    .map(w => (w || '').toLowerCase().trim())
    .filter(Boolean);

  // Tokenize words as well as check direct phrases
  const tokens = lower
    .replace(/[.,!?;:*_~'"()[\]{}/\\|-]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  for (const bad of combinedList) {
    if (bad.length <= 3) {
      // Short words like 'amk', 'aq', 'oç', 'piç', 'sik' match exact token so normal words aren't false-flagged
      if (tokens.includes(bad)) return bad;
    } else {
      if (lower.includes(bad) || tokens.includes(bad)) return bad;
    }
  }
  return null;
}

function checkProfanityAndAutoKick(socket, user, text, channelName = 'Sohbet') {
  if (!user || !text) return false;
  const matched = findMatchedBadWord(text);
  if (!matched) return false;

  const targetRoomId = user.roomId || 'tek-oturma-odasi';
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const ss = String(now.getSeconds()).padStart(2, '0');

  // Turn off mic/camera & remove user from room and site
  user.onMicQueue = false;
  user.onAir = false;
  user.camOn = false;
  socket.leave(targetRoomId);
  activeSockets.delete(socket.id);

  // If it was a non-bot registered user, also remove from active preset list so they disappear from the room list
  if (user.id && !user.id.startsWith('bot-') && user.id !== 'u-root') {
    db.presetUsers = db.presetUsers.filter(u => u.id !== user.id);
    saveDB();
  }

  // Notify the kicked user immediately & force full site expulsion
  socket.emit('moderation:kicked', {
    autoFilter: true,
    fullSiteKick: true,
    bannedWord: matched,
    username: user.username,
    reason: `Küfür veya yasaklı ifade ("${matched}") kullandığınız tespit edildiği için Otomatik Güvenlik Sistemi tarafından komple siteden atıldınız!`
  });

  // Disconnect their socket connection completely after delivering the kick packet
  setTimeout(() => {
    try {
      socket.disconnect(true);
    } catch (e) {}
  }, 150);

  // Announce automatic kick in the room chat
  const sysKickMsg = {
    id: 'msg-kick-' + Date.now(),
    type: 'user',
    userId: 'system-guard',
    username: '🛡️ OTOMATİK GÜVENLİK',
    avatar: 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=120&auto=format&fit=crop&q=80',
    rank: 'root',
    text: `⛔ "${user.username}" küfür veya yasaklı ifade kullandığı için Otomatik Filtre tarafından odadan atıldı!`,
    time: `${hh}:${mm}`,
    fullDate: `26 Kasım 2026 / ${hh}:${mm}:${ss}`
  };

  if (!roomMessages[targetRoomId]) roomMessages[targetRoomId] = [];
  roomMessages[targetRoomId].push(sysKickMsg);
  io.to(targetRoomId).emit('chat:new_message', sysKickMsg);

  // Update room user list & speakers
  io.emit('state:users', getAllUsers());
  io.to(targetRoomId).emit('room:speakers', {
    roomId: targetRoomId,
    speakers: getRoomSpeakers(targetRoomId)
  });

  // Record in Admin Panel logs
  addAdminLog(
    '🛡️ Otomatik Filtre',
    `${user.username} [${channelName}] alanında yasaklı ifade ("${matched}") kullandığı için otomatik olarak odadan atıldı.`
  );

  return true;
}

// ==================== REST API FOR ADMIN & INITIAL STATE ====================
app.get('/admin', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Member Registration (Yeni Üye Kaydı)
app.post('/api/auth/register', (req, res) => {
  const { username, password, gender, city, statusText, avatar, roomId } = req.body;
  const cleanName = (username || '').trim();
  const cleanPass = (password || '').trim();

  if (!cleanName || cleanName.length < 2) {
    return res.status(400).json({ error: 'Lütfen en az 2 karakterli bir kullanıcı adı (rumuz) girin.' });
  }
  if (!cleanPass || cleanPass.length < 3) {
    return res.status(400).json({ error: 'Lütfen en az 3 karakterli bir şifre belirleyin.' });
  }

  // Check if username is already taken
  const rootName = (db.rootProfile && db.rootProfile.username) || 'ZERO';
  const existsInPresets = db.presetUsers.some(
    u => u.username.toLowerCase() === cleanName.toLowerCase()
  );
  if (
    existsInPresets ||
    cleanName.toLowerCase() === 'root' ||
    cleanName.toLowerCase() === rootName.toLowerCase()
  ) {
    return res.status(400).json({ error: 'Bu kullanıcı adı (rumuz) zaten kayıtlı! Lütfen başka bir rumuz seçin veya Üye Girişi yapın.' });
  }

  const defaultAv =
    gender === 'female'
      ? 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=120&auto=format&fit=crop&q=80'
      : 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=120&auto=format&fit=crop&q=80';

  const newUserId = 'u-' + Date.now();
  const newUser = {
    id: newUserId,
    username: cleanName,
    password: cleanPass,
    gender: gender || 'male',
    roleTitle: 'Üye',
    rank: 'member',
    statusText: (statusText || '').trim() || '🤍 TURKUAZ FM Kayıtlı Üyesi',
    avatar: (avatar || '').trim() || defaultAv,
    roomId: roomId || 'tek-oturma-odasi',
    lastIp: getRealClientIp(req),
    handRaised: true,
    onAir: false,
    onMicQueue: false,
    isMobile: false,
    camOn: false,
    micMuted: false
  };

  db.presetUsers.unshift(newUser);
  io.emit('state:registered_users', db.presetUsers);

  if (!db.userBios) db.userBios = {};
  db.userBios[newUserId] = {
    cover: 'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=1200&auto=format&fit=crop&q=80',
    bio: `🤍 Merhaba! Ben ${cleanName}, TURKUAZ FM Sesli Sohbet ve Okey Platformu üyesiyim.`,
    city: (city || '').trim() || 'İstanbul',
    joinDate: 'Kasım 2026'
  };

  if (!db.wallPosts) db.wallPosts = [];
  db.wallPosts.unshift({
    id: 'wp-' + Date.now(),
    wallOwnerId: newUserId,
    authorId: newUserId,
    authorName: cleanName,
    authorAvatar: newUser.avatar,
    authorRank: 'member',
    mood: '✨ Yeni Üye',
    text: `Merhaba TURKUAZ FM ailesi! Aranıza yeni katıldım, herkese keyifli sohbetler ve iyi oyunlar dilerim. 🤍☕🎲`,
    image: null,
    time: 'Az önce',
    likes: ['u-root', 'bot-1', 'bot-2'],
    comments: []
  });

  saveDB();
  addAdminLog(cleanName, 'Sisteme yeni kayıtlı üye olarak katıldı.');
  io.emit('state:users', getAllUsers());
  io.emit('wall:updated', { wallPosts: db.wallPosts, userBios: db.userBios });

  res.json({ ok: true, user: newUser });
});

function isVipOrStaffRank(rank) {
  return ['root', 'owner', 'superadmin', 'dj', 'operator', 'vip'].includes(rank);
}

function isVipOnlyRoom(roomOrId) {
  const room =
    typeof roomOrId === 'string'
      ? (db.rooms || []).find(r => r.id === roomOrId)
      : roomOrId;
  if (!room) return roomOrId === 'vip-ozel-oda';
  return room.id === 'vip-ozel-oda' || /vip|yetkili/i.test(room.name || '');
}

// Member Login with Username & Password (Üye ve Yetkili Girişi)
function getRealClientIp(reqOrHandshake) {
  try {
    const headers = reqOrHandshake?.headers || {};
    const xff = headers['x-forwarded-for'];
    if (xff) {
      const first = String(xff).split(',')[0].trim();
      if (first) return first.replace(/^::ffff:/, '');
    }
    const raw =
      reqOrHandshake?.address ||
      reqOrHandshake?.socket?.remoteAddress ||
      reqOrHandshake?.connection?.remoteAddress ||
      '';
    return String(raw).replace(/^::ffff:/, '').trim();
  } catch (e) {
    return '';
  }
}

app.post('/api/auth/login', (req, res) => {
  const { username, password, roomId } = req.body;
  const cleanName = (username || '').trim();
  const cleanPass = (password || '').trim();

  if (!cleanName || !cleanPass) {
    return res.status(400).json({ error: 'Lütfen kullanıcı adınızı ve şifrenizi girin.' });
  }

  // Check Root / ZERO Admin login
  const rootProfile = db.rootProfile || {
    id: 'u-root',
    username: 'ZERO',
    roleTitle: 'Admin',
    rank: 'root',
    statusText: 'Sistem Yöneticisi',
    avatar: 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=120&auto=format&fit=crop&q=80',
    isRootBadge: true,
    roomId: 'tek-oturma-odasi',
    password: '123'
  };

  const rootPass = (rootProfile.password && rootProfile.password !== '123')
    ? rootProfile.password
    : 'turkuazfm_3554';
  if (
    (cleanName.toLowerCase() === 'root' ||
      cleanName.toLowerCase() === (rootProfile.username || 'zero').toLowerCase()) &&
    cleanPass === rootPass
  ) {
    if (roomId) rootProfile.roomId = roomId;
    const adminToken = crypto.randomBytes(24).toString('hex');
    adminTokens.add(adminToken);
    return res.json({ ok: true, user: rootProfile, adminToken });
  }

  // Check registered / preset users
  const found = db.presetUsers.find(
    u => u.username.toLowerCase() === cleanName.toLowerCase()
  );
  if (!found) {
    return res.status(401).json({ error: 'Böyle bir kayıtlı üye bulunamadı. Lütfen önce "Üye Kaydı" sekmesinden kayıt olun.' });
  }

  const expectedPass = found.password || '123';
  if (cleanPass !== expectedPass) {
    return res.status(401).json({ error: 'Hatalı şifre girdiniz! Lütfen tekrar deneyin.' });
  }

  if (roomId && isVipOnlyRoom(roomId) && !isVipOrStaffRank(found.rank)) {
    return res.status(403).json({
      error: '🔒 VIP & Yetkili Toplantı Odasına yalnızca Yetkililer ve VIP Üyeler girebilir! Lütfen başka bir oda seçin.'
    });
  }

  if (roomId) found.roomId = roomId;
  saveDB();
  const isStaffUser = ['root', 'owner', 'superadmin', 'operator', 'dj'].includes((found.rank || '').toLowerCase());
  let adminToken = null;
  if (isStaffUser) {
    adminToken = crypto.randomBytes(24).toString('hex');
    adminTokens.add(adminToken);
  }
  return res.json({ ok: true, user: found, adminToken });
});

// Protect all /api/admin/* endpoints with admin session token
app.use('/api/admin', (req, res, next) => {
  const token = String(req.headers['x-admin-token'] || '').trim();
  if (!token || !adminTokens.has(token)) {
    return res.status(401).json({ error: '🔒 Yetkisiz erişim! Yönetici oturumu gerekli.' });
  }
  next();
});

app.get('/api/bootstrap', (req, res) => {
  res.json({
    settings: db.settings,
    ranks: db.ranks,
    rooms: db.rooms,
    users: getAllUsers(),
    registeredUsers: db.presetUsers || [],
    bans: db.bans,
    logs: db.logs,
    wallPosts: db.wallPosts || [],
    userBios: db.userBios || {}
  });
});

app.post('/api/admin/settings', (req, res) => {
  db.settings = { ...db.settings, ...req.body };
  saveDB();
  addAdminLog('Root', 'Site ve tasarım ayarları güncellendi.');
  io.emit('state:settings', db.settings);
  res.json({ ok: true, settings: db.settings });
});

app.post('/api/admin/ranks', (req, res) => {
  const { id, name, stars, color, type, isAdmin, canMod } = req.body;
  if (!id) return res.status(400).json({ error: 'Rank ID gerekli' });
  db.ranks[id] = {
    ...(db.ranks[id] || {}),
    id,
    name,
    stars: Number(stars) || 0,
    color: color || '#d32f2f',
    type: type || 'circle',
    isAdmin: Boolean(isAdmin),
    canMod: Boolean(canMod)
  };
  saveDB();
  addAdminLog('Root', `Rütbe güncellendi: ${name} (${stars} yıldız)`);
  io.emit('state:ranks', db.ranks);
  io.emit('state:users', getAllUsers());
  res.json({ ok: true, ranks: db.ranks });
});

app.post('/api/admin/rooms', (req, res) => {
  const { id, name, subtitle, password, capacity, userCountBase } = req.body;
  if (id) {
    const idx = db.rooms.findIndex(r => r.id === id);
    if (idx !== -1) {
      db.rooms[idx] = {
        ...db.rooms[idx],
        name: name || db.rooms[idx].name,
        subtitle: subtitle !== undefined ? subtitle : db.rooms[idx].subtitle,
        password: password !== undefined ? password : db.rooms[idx].password,
        capacity: Number(capacity) || 250,
        userCountBase: Number(userCountBase) || 30
      };
      addAdminLog('Root', `Oda düzenlendi: ${db.rooms[idx].name}`);
    }
  } else {
    const newId = 'oda-' + Date.now();
    const newRoom = {
      id: newId,
      name: name || 'YENİ SOHBET ODASI',
      subtitle: subtitle || '🤍 Hoşgeldiniz 🤍',
      password: password || '',
      capacity: Number(capacity) || 250,
      userCountBase: Number(userCountBase) || 25,
      isLocked: false,
      order: db.rooms.length + 1
    };
    db.rooms.push(newRoom);
    roomMessages[newId] = [];
    addAdminLog('Root', `Yeni oda açıldı: ${newRoom.name}`);
  }
  saveDB();
  io.emit('state:rooms', db.rooms);
  res.json({ ok: true, rooms: db.rooms });
});

app.delete('/api/admin/rooms/:id', (req, res) => {
  const roomId = req.params.id;
  if (roomId === 'tek-oturma-odasi') {
    return res.status(400).json({ error: 'Ana oda silinemez.' });
  }
  db.rooms = db.rooms.filter(r => r.id !== roomId);
  saveDB();
  addAdminLog('Root', `Oda silindi (${roomId})`);
  io.emit('state:rooms', db.rooms);
  res.json({ ok: true, rooms: db.rooms });
});

app.post('/api/admin/users', (req, res) => {
  const { id, username, rank, statusText, avatar, chatColor, handRaised, onAir, onMicQueue, camOn, micMuted } = req.body;
  const rankObj = db.ranks[rank] || db.ranks.member;

  if (id) {
    if (id === 'u-root' && db.rootProfile) {
      db.rootProfile = {
        ...db.rootProfile,
        username: username || db.rootProfile.username,
        statusText: statusText !== undefined ? statusText : db.rootProfile.statusText,
        avatar: avatar || db.rootProfile.avatar,
        chatColor: chatColor !== undefined ? chatColor : (db.rootProfile.chatColor || '')
      };
    }
    const pIdx = db.presetUsers.findIndex(u => u.id === id);
    if (pIdx !== -1) {
      db.presetUsers[pIdx] = {
        ...db.presetUsers[pIdx],
        username: username || db.presetUsers[pIdx].username,
        rank: rank || db.presetUsers[pIdx].rank,
        roleTitle: rankObj.name,
        statusText: statusText !== undefined ? statusText : db.presetUsers[pIdx].statusText,
        avatar: avatar || db.presetUsers[pIdx].avatar,
        chatColor: chatColor !== undefined ? chatColor : (db.presetUsers[pIdx].chatColor || ''),
        handRaised: handRaised !== undefined ? Boolean(handRaised) : db.presetUsers[pIdx].handRaised,
        onAir: onAir !== undefined ? Boolean(onAir) : db.presetUsers[pIdx].onAir,
        onMicQueue: onMicQueue !== undefined ? Boolean(onMicQueue) : db.presetUsers[pIdx].onMicQueue,
        camOn: camOn !== undefined ? Boolean(camOn) : db.presetUsers[pIdx].camOn,
        micMuted: micMuted !== undefined ? Boolean(micMuted) : db.presetUsers[pIdx].micMuted
      };
    }
    for (const [sId, sUser] of activeSockets.entries()) {
      if (sUser.id === id) {
        sUser.username = username || sUser.username;
        sUser.rank = rank || sUser.rank;
        sUser.roleTitle = rankObj.name;
        if (statusText !== undefined) sUser.statusText = statusText;
        if (avatar) sUser.avatar = avatar;
        if (chatColor !== undefined) sUser.chatColor = chatColor;
        if (handRaised !== undefined) sUser.handRaised = Boolean(handRaised);
        if (onAir !== undefined) sUser.onAir = Boolean(onAir);
        if (onMicQueue !== undefined) sUser.onMicQueue = Boolean(onMicQueue);
        if (camOn !== undefined) sUser.camOn = Boolean(camOn);
        if (micMuted !== undefined) sUser.micMuted = Boolean(micMuted);
        io.to(sId).emit('self:updated', sUser);
      }
    }
    addAdminLog('Root', `${username || id} kullanıcısının yetki/bilgileri güncellendi (${rankObj.name}).`);
  } else {
    const newUser = {
      id: 'u-' + Date.now(),
      username: username || 'YeniYetkili',
      roleTitle: rankObj.name,
      rank: rank || 'operator',
      statusText: statusText || 'Görev Başında',
      avatar: avatar || 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=120&auto=format&fit=crop&q=80',
      roomId: 'tek-oturma-odasi',
      handRaised: true,
      onAir: false,
      isMobile: false,
      camOn: false,
      micMuted: false,
      password: '123'
    };
    db.presetUsers.push(newUser);
    addAdminLog('Root', `Yeni kullanıcı/yetkili eklendi: ${newUser.username} (${rankObj.name})`);
  }
  saveDB();
  io.emit('state:users', getAllUsers());
  io.emit('room:speakers', {
    roomId: 'tek-oturma-odasi',
    speakers: getRoomSpeakers('tek-oturma-odasi')
  });
  res.json({ ok: true, users: getAllUsers() });
});

app.delete('/api/admin/users/:id', (req, res) => {
  const targetId = req.params.id;
  if (targetId === 'u-root') {
    return res.status(400).json({ error: 'Root hesabı silinemez.' });
  }
  db.presetUsers = db.presetUsers.filter(u => u.id !== targetId);
  for (const [sId, sUser] of activeSockets.entries()) {
    if (sUser.id === targetId) {
      io.to(sId).emit('moderation:kicked', { reason: 'Hesabınız yönetici tarafından silindi.' });
      activeSockets.delete(sId);
    }
  }
  saveDB();
  addAdminLog('Root', `Kullanıcı silindi (${targetId})`);
  io.emit('state:users', getAllUsers());
  res.json({ ok: true, users: getAllUsers() });
});

app.post('/api/admin/unban', (req, res) => {
  const { id } = req.body;
  db.bans = db.bans.filter(b => b.id !== id);
  saveDB();
  addAdminLog('Root', `Yasak kaldırıldı (${id})`);
  io.emit('admin:bans', db.bans);
  res.json({ ok: true, bans: db.bans });
});

// ==================== SOCKET.IO REAL-TIME ENGINE ====================
io.on('connection', (socket) => {
  // User joins or switches identity (Root, DJFeRHaT, Guest, or Custom Login)
  socket.on('user:login', (payload = {}) => {
    const mode = payload.mode || 'root';
    const isPreview = Boolean(payload.isPreview);
    const socketIp = getRealClientIp(socket.handshake);
    let userObj;

    if (mode === 'preset' && payload.userId) {
      if (payload.userId === 'u-root' && db.rootProfile) {
        userObj = {
          ...db.rootProfile,
          roomId: payload.roomId || db.rootProfile.roomId || 'tek-oturma-odasi',
          socketId: socket.id,
          realIp: socketIp,
          isPreview
        };
      } else {
        const found = db.presetUsers.find(u => u.id === payload.userId);
        if (found) {
          if (payload.roomId) found.roomId = payload.roomId;
          if (socketIp) {
            found.lastIp = socketIp;
            saveDB();
          }
          userObj = { ...found, socketId: socket.id, realIp: socketIp, isPreview };
        }
      }
    } else if (mode === 'guest') {
      const randNum = Math.floor(100 + Math.random() * 900);
      const guestName = payload.username || `ArkadasCafe-${randNum}`;
      userObj = {
        id: 'guest-' + socket.id.slice(0, 5),
        username: guestName,
        roleTitle: 'Misafir',
        rank: 'guest',
        statusText: 'Misafir',
        avatar: 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=120&auto=format&fit=crop&q=80',
        isDefaultGuestAvatar: true,
        roomId: payload.roomId || 'tek-oturma-odasi',
        handRaised: false,
        realIp: socketIp,
        isPreview: false,
        onAir: false,
        isMobile: false,
        camOn: false,
        micMuted: false,
        onMicQueue: false,
        socketId: socket.id
      };
    } else if (mode === 'custom') {
      const existing = db.presetUsers.find(
        u => u.username.toLowerCase() === (payload.username || '').toLowerCase()
      );
      if (existing) {
        userObj = { ...existing, socketId: socket.id };
      } else {
        const chosenRank = db.ranks[payload.rank] ? payload.rank : 'member';
        userObj = {
          id: 'u-' + socket.id.slice(0, 6),
          username: payload.username || 'Kullanıcı',
          roleTitle: db.ranks[chosenRank].name,
          rank: chosenRank,
          statusText: payload.statusText || 'Sohbette',
          avatar: payload.avatar || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=120&auto=format&fit=crop&q=80',
          roomId: payload.roomId || 'tek-oturma-odasi',
          handRaised: false,
          onAir: false,
          isMobile: false,
          camOn: false,
          micMuted: false,
          onMicQueue: false,
          socketId: socket.id
        };
      }
    }

    if (!userObj) {
      const rootPreset = db.rootProfile || db.presetUsers.find(u => u.id === 'u-root') || {
        id: 'u-root',
        username: 'ZERO',
        roleTitle: 'Root',
        rank: 'root',
        statusText: 'Sistem Yöneticisi',
        avatar: 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=120&auto=format&fit=crop&q=80',
        isRootBadge: true,
        roomId: 'tek-oturma-odasi',
        handRaised: false,
        onAir: false,
        isMobile: false,
        camOn: false,
        micMuted: false,
        onMicQueue: false
      };
      userObj = { ...rootPreset, socketId: socket.id };
    }

    if (!userObj.realIp) userObj.realIp = socketIp;
    if (typeof userObj.isPreview === 'undefined') userObj.isPreview = isPreview;
    userObj.tabId = payload.tabId || '';

    Object.assign(userObj, getUserLevelInfo(userObj.id));
    activeSockets.set(socket.id, userObj);
    socket.join(userObj.roomId);

    socket.emit('auth:success', {
      self: userObj,
      settings: db.settings,
      ranks: db.ranks,
      rooms: db.rooms,
      users: getAllUsers(),
      messages: [],
      speakers: getRoomSpeakers(userObj.roomId),
      wallPosts: db.wallPosts || [],
      userBios: db.userBios || {},
      friendState: getUserFriendState(userObj.id),
      blockedUsers: getUserBlockedList(userObj.id)
    });

    io.emit('state:users', getAllUsers());
    emitRoomJoinAnnouncement(userObj.roomId, userObj.username);
  });

  // Switch Room
  socket.on('room:join', ({ roomId, password }) => {
    const user = activeSockets.get(socket.id);
    if (!user) return;
    const targetRoom = db.rooms.find(r => r.id === roomId);
    if (!targetRoom) return;

    const userRank = db.ranks[user.rank] || db.ranks.guest;
    if (isVipOnlyRoom(targetRoom) && !isVipOrStaffRank(user.rank)) {
      socket.emit('toast:error', '🔒 VIP & Yetkili Toplantı Odasına yalnızca Yetkililer ve VIP Üyeler girebilir!');
      return;
    }
    if (targetRoom.password && targetRoom.password !== password && !userRank.isAdmin && !isVipOrStaffRank(user.rank)) {
      socket.emit('toast:error', 'Bu oda şifrelidir! Doğru şifreyi girin.');
      return;
    }

    socket.leave(user.roomId);
    user.roomId = roomId;
    socket.join(roomId);

    // Sync preset user if matches
    if (user.id === 'u-root') {
      db.rootProfile = {
        ...(db.rootProfile || {}),
        id: 'u-root',
        username: user.username,
        roleTitle: user.roleTitle || 'Root',
        rank: user.rank || 'root',
        statusText: user.statusText,
        avatar: user.avatar,
        isRootBadge: true,
        roomId: user.roomId
      };
      saveDB();
    }

    const pIdx = db.presetUsers.findIndex(u => u.id === user.id);
    if (pIdx !== -1) db.presetUsers[pIdx].roomId = roomId;

    if (!roomMessages[roomId]) roomMessages[roomId] = [];

    socket.emit('room:joined', {
      room: targetRoom,
      messages: [],
      speakers: getRoomSpeakers(roomId)
    });
    io.emit('state:users', getAllUsers());
    emitRoomJoinAnnouncement(roomId, user.username);
  });

  // Send Chat Message (Supports Replies, Stickers, Images, Slow-Mode & Word Filter)
  socket.on('chat:message', (payload) => {
    const user = activeSockets.get(socket.id);
    if (!user) return;

    if (user.isMutedChat) {
      socket.emit('toast:error', 'Sohbette susturuldunuz, mesaj gönderemezsiniz.');
      return;
    }

    // 3 saniye ard arda mesaj engeli
    const nowMs = Date.now();
    if (user.lastChatSentAt && nowMs - user.lastChatSentAt < 3000) {
      const waitSec = Math.ceil((3000 - (nowMs - user.lastChatSentAt)) / 1000);
      socket.emit('toast:error', `⏱️ Arka arkaya mesaj yazmak için ${waitSec} saniye beklemelisiniz.`);
      return;
    }
    user.lastChatSentAt = nowMs;

    let text = (payload.text || '').trim();
    if (!text && !payload.sticker && !payload.image) return;

    // Otomatik Küfür & Yasaklı Kelime Filtresi -> Küfür edeni direkt odadan atar!
    if (checkProfanityAndAutoKick(socket, user, text, 'Ana Sohbet')) {
      return;
    }

    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const ss = String(now.getSeconds()).padStart(2, '0');

    const msgObj = {
      id: 'msg-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      type: 'user',
      userId: user.id,
      username: user.username,
      avatar: user.avatar,
      rank: user.rank,
      text,
      sticker: payload.sticker || null,
      image: payload.image || null,
      replyTo: payload.replyTo || null,
      chatColor: user.chatColor || '',
      time: `${hh}:${mm}`,
      fullDate: `19 Kasım 2026 / ${hh}:${mm}:${ss}`
    };

    if (!roomMessages[user.roomId]) roomMessages[user.roomId] = [];
    roomMessages[user.roomId].push(msgObj);
    if (roomMessages[user.roomId].length > 150) {
      roomMessages[user.roomId] = roomMessages[user.roomId].slice(-150);
    }

    // Clear typing indicator once message is sent
    user.isTyping = false;
    io.to(user.roomId).emit('room:speakers', {
      roomId: user.roomId,
      speakers: getRoomSpeakers(user.roomId)
    });

    io.to(user.roomId).emit('chat:new_message', msgObj);

    // Sohbet mesajı puanı (+15 puan) -> Seviye anında güncellenir
    awardUserPoints(user.id, 15);
    io.emit('state:users', getAllUsers());
  });

  // Real-time typing indicator (shows [••• Username] at bottom-left ONLY while user is actively typing)
  socket.on('chat:typing', ({ isTyping }) => {
    const user = activeSockets.get(socket.id);
    if (!user) return;
    const nextState = Boolean(isTyping);
    if (user.isTyping !== nextState) {
      user.isTyping = nextState;
      io.to(user.roomId).emit('room:speakers', {
        roomId: user.roomId,
        speakers: getRoomSpeakers(user.roomId)
      });
    }
  });

  // Delete single message (Staff ONLY)
  socket.on('chat:delete_message', ({ msgId }) => {
    const user = activeSockets.get(socket.id);
    if (!user) return;
    if (!isStaffRank(user.rank)) {
      socket.emit('toast:error', '🛡️ Sohbet mesajlarını yalnızca yetkililer silebilir!');
      return;
    }
    const list = roomMessages[user.roomId] || [];
    roomMessages[user.roomId] = list.filter(m => m.id !== msgId);
    io.to(user.roomId).emit('chat:deleted_message', { msgId });
  });

  // Clear room chat (Staff only: Admin, Site Sahibi, Süper Admin, Operatör, DJ)
  socket.on('chat:clear_room', () => {
    const user = activeSockets.get(socket.id);
    if (!user) return;
    if (!isStaffRank(user.rank)) {
      socket.emit('toast:error', '🛡️ Sohbet yazışmalarını yalnızca yetkililer temizleyebilir!');
      return;
    }
    roomMessages[user.roomId] = [];
    io.to(user.roomId).emit('chat:cleared', { actor: user.username });
    addAdminLog(user.username, `${user.roomId} odasının sohbet yazışmalarını temizledi.`);
  });

  // Toggle Hand Raise / Microphone Queue / On-Air / Camera
  socket.on('media:toggle', (changes) => {
    const user = activeSockets.get(socket.id);
    if (!user) return;

    if (changes.handRaised !== undefined) user.handRaised = Boolean(changes.handRaised);
    if (changes.onAir !== undefined) user.onAir = Boolean(changes.onAir);
    if (changes.onMicQueue !== undefined) user.onMicQueue = Boolean(changes.onMicQueue);
    if (changes.camOn !== undefined) user.camOn = Boolean(changes.camOn);
    if (changes.micMuted !== undefined) user.micMuted = Boolean(changes.micMuted);

    if (user.id === 'u-root') {
      db.rootProfile = {
        ...(db.rootProfile || {}),
        id: 'u-root',
        username: user.username,
        roleTitle: user.roleTitle || 'Root',
        rank: user.rank || 'root',
        statusText: user.statusText,
        avatar: user.avatar,
        isRootBadge: true,
        roomId: user.roomId
      };
      saveDB();
    }

    const pIdx = db.presetUsers.findIndex(u => u.id === user.id);
    if (pIdx !== -1) {
      db.presetUsers[pIdx] = { ...db.presetUsers[pIdx], ...changes };
    }

    socket.emit('self:updated', user);
    io.emit('state:users', getAllUsers());
    io.to(user.roomId).emit('room:speakers', {
      roomId: user.roomId,
      speakers: getRoomSpeakers(user.roomId)
    });
  });

  // Update Own Profile (Nickname, Status Text, Avatar)
  socket.on('profile:update', (data) => {
    const user = activeSockets.get(socket.id);
    if (!user) return;

    if (data.username) user.username = data.username.trim();
    if (data.statusText !== undefined) user.statusText = data.statusText.trim();
    if (data.avatar) {
      user.avatar = data.avatar;
      user.isDefaultGuestAvatar = false;
    }

    if (user.id === 'u-root') {
      db.rootProfile = {
        ...(db.rootProfile || {}),
        id: 'u-root',
        username: user.username,
        roleTitle: user.roleTitle || 'Root',
        rank: user.rank || 'root',
        statusText: user.statusText,
        avatar: user.avatar,
        isRootBadge: true,
        roomId: user.roomId
      };
      saveDB();
    }

    const pIdx = db.presetUsers.findIndex(u => u.id === user.id);
    if (pIdx !== -1) {
      db.presetUsers[pIdx].username = user.username;
      db.presetUsers[pIdx].statusText = user.statusText;
      db.presetUsers[pIdx].avatar = user.avatar;
      saveDB();
    }

    socket.emit('self:updated', user);
    io.emit('state:users', getAllUsers());
  });

  // Member Security Settings (Email & Password Update)
  socket.on('profile:security_update', (data = {}) => {
    const user = activeSockets.get(socket.id);
    if (!user) return;

    if (user.rank === 'guest' || String(user.id || '').startsWith('guest-')) {
      socket.emit('profile:security_result', {
        ok: false,
        message: '⚠️ Misafir hesapları şifre değiştiremez. Lütfen önce üye kaydı oluşturun.'
      });
      return;
    }

    const cleanEmail = String(data.email || '').trim();
    const currentPassword = String(data.currentPassword || '').trim();
    const newPassword = String(data.newPassword || '').trim();

    if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      socket.emit('profile:security_result', {
        ok: false,
        message: '⚠️ Geçersiz e-posta adresi formatı.'
      });
      return;
    }

    let record = null;
    if (user.id === 'u-root') {
      if (!db.rootProfile) db.rootProfile = { id: 'u-root', username: user.username, password: '123' };
      record = db.rootProfile;
    } else {
      record = db.presetUsers.find(u => u.id === user.id);
    }

    if (!record) {
      socket.emit('profile:security_result', {
        ok: false,
        message: '⚠️ Kayıtlı üye hesabı bulunamadı.'
      });
      return;
    }

    if (newPassword) {
      const savedPass = record.password || '123';
      if (currentPassword !== savedPass) {
        socket.emit('profile:security_result', {
          ok: false,
          message: '❌ Mevcut şifreniz hatalı! Lütfen kontrol edip tekrar deneyin.'
        });
        return;
      }
      if (newPassword.length < 4) {
        socket.emit('profile:security_result', {
          ok: false,
          message: '⚠️ Yeni şifre en az 4 karakter olmalıdır.'
        });
        return;
      }
      record.password = newPassword;
    }

    if (cleanEmail !== '') {
      record.email = cleanEmail;
      user.email = cleanEmail;
    }

    saveDB();
    socket.emit('self:updated', user);
    socket.emit('profile:security_result', {
      ok: true,
      message: newPassword
        ? '✅ E-posta ve şifreniz başarıyla güncellendi!'
        : '✅ E-posta adresiniz başarıyla güncellendi!'
    });
  });

  // Private Voice / Video Call Invite -> Accept / Reject
  socket.on('okey:treat_fx', (payload = {}) => {
    if (!payload.tableId) return;
    io.emit('okey:treat_fx', {
      tableId: payload.tableId,
      emoji: payload.emoji || '🫖',
      senderName: payload.senderName || 'Oyuncu'
    });
  });

  socket.on('call:invite', ({ toUserId, mode }) => {
    const sender = activeSockets.get(socket.id);
    if (!sender || !toUserId) return;
    const target = findAnyUserProfileById(toUserId);
    if (!target) {
      socket.emit('toast:error', 'Kullanıcı bulunamadı.');
      return;
    }
    if (isBlockedBy(target.id, sender.id) || isBlockedBy(sender.id, target.id)) {
      socket.emit('toast:error', '🚫 Engelleme nedeniyle bu kullanıcıyı arayamazsınız.');
      return;
    }
    let delivered = false;
    for (const [sid, u] of activeSockets.entries()) {
      if (u.id === target.id) {
        io.to(sid).emit('call:incoming', {
          fromId: sender.id,
          fromName: sender.username,
          fromAvatar: sender.avatar,
          mode: mode === 'video' ? 'video' : 'audio'
        });
        delivered = true;
      }
    }
    if (!delivered) {
      socket.emit('toast:info', '⚠️ Kullanıcı şu an çevrimiçi değil.');
    }
  });

  socket.on('call:accept', ({ toUserId, mode }) => {
    const sender = activeSockets.get(socket.id);
    if (!sender || !toUserId) return;
    for (const [sid, u] of activeSockets.entries()) {
      if (u.id === toUserId) {
        io.to(sid).emit('call:accepted', {
          fromId: sender.id,
          fromName: sender.username,
          fromAvatar: sender.avatar,
          mode: mode === 'video' ? 'video' : 'audio'
        });
      }
    }
  });

  socket.on('call:reject', ({ toUserId, mode }) => {
    const sender = activeSockets.get(socket.id);
    if (!sender || !toUserId) return;
    for (const [sid, u] of activeSockets.entries()) {
      if (u.id === toUserId) {
        io.to(sid).emit('call:rejected', {
          fromId: sender.id,
          fromName: sender.username,
          mode: mode === 'video' ? 'video' : 'audio'
        });
      }
    }
  });

  socket.on('call:end', ({ toUserId }) => {
    const sender = activeSockets.get(socket.id);
    if (!sender || !toUserId) return;
    for (const [sid, u] of activeSockets.entries()) {
      if (u.id === toUserId) {
        io.to(sid).emit('call:ended', {
          fromId: sender.id,
          fromName: sender.username
        });
      }
    }
  });

  // WebRTC Signaling Relay for Real 2-Way Voice & Video Calls
  socket.on('webrtc:offer', ({ toUserId, offer, mode }) => {
    const sender = activeSockets.get(socket.id);
    if (!sender || !toUserId || !offer) return;
    for (const [sid, u] of activeSockets.entries()) {
      if (u.id === toUserId) {
        io.to(sid).emit('webrtc:offer', { fromId: sender.id, offer, mode });
      }
    }
  });

  socket.on('webrtc:answer', ({ toUserId, answer }) => {
    const sender = activeSockets.get(socket.id);
    if (!sender || !toUserId || !answer) return;
    for (const [sid, u] of activeSockets.entries()) {
      if (u.id === toUserId) {
        io.to(sid).emit('webrtc:answer', { fromId: sender.id, answer });
      }
    }
  });

  socket.on('webrtc:ice', ({ toUserId, candidate }) => {
    const sender = activeSockets.get(socket.id);
    if (!sender || !toUserId || !candidate) return;
    for (const [sid, u] of activeSockets.entries()) {
      if (u.id === toUserId) {
        io.to(sid).emit('webrtc:ice', { fromId: sender.id, candidate });
      }
    }
  });

  // Private Message (Özel Mesaj)
  socket.on('pm:send', ({ toUserId, text }) => {
    const sender = activeSockets.get(socket.id);
    if (!sender || !text) return;

    if (checkProfanityAndAutoKick(socket, sender, text, 'Özel Mesaj')) {
      return;
    }

    const target = findAnyUserProfileById(toUserId);
    if (!target) {
      socket.emit('toast:error', 'Kullanıcı bulunamadı.');
      return;
    }

    if (isBlockedBy(target.id, sender.id) || isBlockedBy(sender.id, target.id)) {
      socket.emit('toast:error', '🚫 Engelleme nedeniyle bu kullanıcı ile özel mesajlaşamazsınız.');
      return;
    }

    const now = new Date();
    const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

    const pmObj = {
      id: 'pm-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5),
      fromId: sender.id,
      fromName: sender.username,
      fromAvatar: sender.avatar,
      toId: target.id,
      toName: target.username,
      text: String(text).trim(),
      time
    };

    // Deliver to sender's own active sockets
    for (const [sid, u] of activeSockets.entries()) {
      if (u.id === sender.id) {
        io.to(sid).emit('pm:message', pmObj);
      }
    }

    // Deliver to ALL live sockets of the recipient
    let deliveredOnline = false;
    for (const [sid, u] of activeSockets.entries()) {
      if (u.id === target.id && sid !== socket.id) {
        io.to(sid).emit('pm:message', pmObj);
        deliveredOnline = true;
      }
    }

    if (!deliveredOnline && target.id !== sender.id) {
      socket.emit('toast:info', `ℹ️ ${target.username} şu an çevrimdışı görünüyor.`);
    }
  });

  // Moderation Actions (Give Mic, Take Mic, Mute Chat, Kick, Ban, Change Rank)
  socket.on('mod:action', ({ targetUserId, action, value }) => {
    const actor = activeSockets.get(socket.id);
    if (!actor) return;

    const all = getAllUsers();
    const target = all.find(u => u.id === targetUserId);
    if (!target) return;

    const allowedModRanks = ['root', 'owner', 'superadmin', 'operator', 'dj'];
    if (!allowedModRanks.includes(actor.rank)) {
      socket.emit('toast:error', '🛡️ Bu işlem için yetkiniz bulunmuyor.');
      return;
    }

    if (isProtectedRank(target.rank) && target.id !== actor.id) {
      socket.emit('toast:error', '🛡️ Admin (Root) ve Site Sahibi üzerinde hiçbir işlem yapılamaz!');
      return;
    }

    const updateTarget = (updater) => {
      const pIdx = db.presetUsers.findIndex(u => u.id === targetUserId);
      if (pIdx !== -1) updater(db.presetUsers[pIdx]);
      for (const [sId, sUser] of activeSockets.entries()) {
        if (sUser.id === targetUserId) {
          updater(sUser);
          io.to(sId).emit('self:updated', sUser);
        }
      }
    };

    if (action === 'give_mic') {
      updateTarget(u => {
        u.onMicQueue = true;
        u.onAir = true;
        u.micMuted = false;
      });
      addAdminLog(actor.username, `${target.username} kullanıcısına mikrofon verdi.`);
    } else if (action === 'take_mic') {
      updateTarget(u => {
        u.onMicQueue = false;
        u.onAir = false;
      });
      addAdminLog(actor.username, `${target.username} kullanıcısını mikrofondan aldı.`);
    } else if (action === 'toggle_cam') {
      updateTarget(u => {
        u.camOn = !u.camOn;
        if (u.camOn) u.onMicQueue = true;
      });
      addAdminLog(actor.username, `${target.username} kamera durumunu değiştirdi.`);
    } else if (action === 'mute_chat') {
      updateTarget(u => {
        u.isMutedChat = !u.isMutedChat;
        u.micMuted = u.isMutedChat;
      });
      addAdminLog(actor.username, `${target.username} susturma durumunu değiştirdi.`);
    } else if (action === 'set_rank') {
      const rObj = db.ranks[value];
      if (rObj) {
        updateTarget(u => {
          u.rank = value;
          u.roleTitle = rObj.name;
        });
        addAdminLog(actor.username, `${target.username} yetkisini [${rObj.name}] olarak değiştirdi.`);
      }
    } else if (action === 'kick') {
      db.presetUsers = db.presetUsers.filter(u => u.id !== targetUserId);
      for (const [sId, sUser] of activeSockets.entries()) {
        if (sUser.id === targetUserId) {
          io.to(sId).emit('moderation:kicked', { reason: `${actor.username} tarafından odadan atıldınız.` });
        }
      }
      addAdminLog(actor.username, `${target.username} kullanıcısını odadan attı (Kick).`);
    } else if (action === 'ban') {
      db.presetUsers = db.presetUsers.filter(u => u.id !== targetUserId);
      db.bans.push({
        id: 'ban-' + Date.now(),
        username: target.username,
        bannedBy: actor.username,
        ip: '192.168.1.' + Math.floor(20 + Math.random() * 200),
        time: new Date().toLocaleTimeString('tr-TR')
      });
      addAdminLog(actor.username, `${target.username} kullanıcısını siteden yasakladı (IP Ban).`);
      io.emit('admin:bans', db.bans);
    }

    saveDB();
    io.emit('state:users', getAllUsers());
    io.to(actor.roomId).emit('room:speakers', {
      roomId: actor.roomId,
      speakers: getRoomSpeakers(actor.roomId)
    });
  });

  // WebRTC Peer Signaling (Voice & Video Broadcast / 1-on-1 Calls)
  socket.on('webrtc:signal', ({ toSocketId, signal, type }) => {
    if (toSocketId) {
      io.to(toSocketId).emit('webrtc:signal', {
        fromSocketId: socket.id,
        fromUser: activeSockets.get(socket.id),
        signal,
        type
      });
    } else {
      const user = activeSockets.get(socket.id);
      if (user) {
        socket.to(user.roomId).emit('webrtc:signal', {
          fromSocketId: socket.id,
          fromUser: user,
          signal,
          type
        });
      }
    }
  });

  // ==================== CANLI OKEY SOCKET EVENTS ====================
  socket.on('okey:get_tables', () => {
    socket.emit('okey:tables_list', getPublicTablesList());
  });

  socket.on('okey:create_table', ({ name, targetScore, isPaired, fillBots }) => {
    const user = activeSockets.get(socket.id);
    if (!user) return;

    const tableId = 'masa-' + Date.now().toString().slice(-5);
    const newTable = {
      id: tableId,
      name: (name || `${user.username} Okey Masası`).trim(),
      roomId: user.roomId,
      createdBy: user.username,
      targetScore: Number(targetScore) || 10,
      isPaired: Boolean(isPaired),
      status: 'waiting',
      seats: [
        {
          id: user.id,
          username: user.username,
          avatar: user.avatar,
          isBot: false,
          score: 0
        },
        null,
        null,
        null
      ],
      hands: [[], [], [], []],
      discards: [[], [], [], []],
      deck: [],
      indicator: null,
      okeyTile: null,
      turnSeat: 0,
      turnPhase: 'discard',
      winner: null,
      chat: [
        {
          sender: 'Sistem',
          text: `${user.username} masayı kurdu. İyi oyunlar! 🎲`,
          time: new Date().toTimeString().slice(0, 5)
        }
      ]
    };

    if (fillBots) {
      const availableBots = db.presetUsers.filter(b => b.id !== user.id);
      for (let i = 1; i <= 3; i++) {
        const b = availableBots[(i - 1) % availableBots.length];
        if (b) {
          newTable.seats[i] = {
            id: b.id,
            username: b.username,
            avatar: b.avatar,
            isBot: true,
            score: 0
          };
        }
      }
    }

    okeyTables.set(tableId, newTable);

    // Announce new Okey table in the chat room so others can click and join
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const inviteMsg = {
      id: 'msg-' + Date.now(),
      type: 'user',
      userId: user.id,
      username: user.username,
      avatar: user.avatar,
      rank: user.rank,
      text: `🎲 "${newTable.name}" adlı Canlı Okey masasını kurdu!`,
      okeyTableId: tableId,
      okeyTableName: newTable.name,
      time: `${hh}:${mm}`,
      fullDate: `26 Kasım 2026 / ${hh}:${mm}:00`
    };
    if (!roomMessages[user.roomId]) roomMessages[user.roomId] = [];
    roomMessages[user.roomId].push(inviteMsg);
    io.to(user.roomId).emit('chat:new_message', inviteMsg);

    if (newTable.seats.every(Boolean)) {
      startOkeyGameOnTable(newTable);
    } else {
      broadcastTableState(newTable);
    }
  });

  socket.on('okey:join_table', ({ tableId, seatIndex }) => {
    const user = activeSockets.get(socket.id);
    if (!user) return;
    const table = okeyTables.get(tableId);
    if (!table) return;

    // If user is already seated at this table, just send state
    const existingSeat = table.seats.findIndex(s => s && s.id === user.id);
    if (existingSeat !== -1) {
      socket.emit('okey:table_state', serializeTableForUser(table, user.id));
      return;
    }

    let targetSeat = typeof seatIndex === 'number' && !table.seats[seatIndex]
      ? seatIndex
      : table.seats.findIndex(s => s === null);

    // If all 4 seats are bots, replace seat 3 (or seat 0) with the real user
    if (targetSeat === -1) {
      const botSeat = table.seats.findIndex(s => s && s.isBot);
      if (botSeat !== -1) targetSeat = botSeat;
    }

    if (targetSeat !== -1) {
      table.seats[targetSeat] = {
        id: user.id,
        username: user.username,
        avatar: user.avatar,
        isBot: false,
        score: 0
      };
      table.chat.push({
        sender: 'Sistem',
        text: `${user.username} (${targetSeat + 1}. Koltuk) masaya oturdu.`,
        time: new Date().toTimeString().slice(0, 5)
      });
    }

    if (table.status === 'waiting' && table.seats.every(Boolean)) {
      startOkeyGameOnTable(table);
    } else {
      broadcastTableState(table);
    }
  });

  socket.on('okey:fill_bots_and_start', ({ tableId }) => {
    const user = activeSockets.get(socket.id);
    if (!user) return;
    const table = okeyTables.get(tableId);
    if (!table) return;

    const seatedIds = new Set(table.seats.filter(Boolean).map(s => s.id));
    const availableBots = db.presetUsers.filter(b => !seatedIds.has(b.id));
    let botCursor = 0;

    for (let i = 0; i < 4; i++) {
      if (!table.seats[i]) {
        const b = availableBots[botCursor++] || {
          id: 'bot-auto-' + i,
          username: 'MisafirOyuncu-' + (i + 1),
          avatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=120&auto=format&fit=crop&q=80'
        };
        table.seats[i] = {
          id: b.id,
          username: b.username,
          avatar: b.avatar,
          isBot: true,
          score: 0
        };
      }
    }

    startOkeyGameOnTable(table);
  });

  socket.on('okey:add_single_bot', ({ tableId, seatIndex }) => {
    const table = okeyTables.get(tableId);
    if (!table || table.seats[seatIndex]) return;

    const seatedIds = new Set(table.seats.filter(Boolean).map(s => s.id));
    const availableBots = db.presetUsers.filter(b => !seatedIds.has(b.id));
    const pick = availableBots[Math.floor(Math.random() * availableBots.length)];
    if (!pick) return;

    table.seats[seatIndex] = {
      id: pick.id,
      username: pick.username,
      avatar: pick.avatar,
      isBot: true,
      score: 0
    };

    table.chat.push({
      sender: pick.username,
      text: 'Selamlar, iyi oyunlar herkese! 🎲',
      time: new Date().toTimeString().slice(0, 5)
    });

    if (table.status === 'waiting' && table.seats.every(Boolean)) {
      startOkeyGameOnTable(table);
    } else {
      broadcastTableState(table);
    }
  });

  socket.on('okey:draw_deck', ({ tableId }) => {
    const user = activeSockets.get(socket.id);
    if (!user) return;
    const table = okeyTables.get(tableId);
    if (!table || table.status !== 'playing') return;

    const mySeat = table.seats.findIndex(s => s && s.id === user.id);
    if (mySeat === -1 || table.turnSeat !== mySeat || table.turnPhase !== 'draw') return;

    if (table.deck.length === 0) {
      socket.emit('toast:error', 'Ortada taş kalmadı, yeni el başlatılıyor!');
      startOkeyGameOnTable(table);
      return;
    }

    const drawn = table.deck.pop();
    table.hands[mySeat].push(drawn);
    table.turnPhase = 'discard';
    broadcastTableState(table);
  });

  socket.on('okey:draw_discard', ({ tableId }) => {
    const user = activeSockets.get(socket.id);
    if (!user) return;
    const table = okeyTables.get(tableId);
    if (!table || table.status !== 'playing') return;

    const mySeat = table.seats.findIndex(s => s && s.id === user.id);
    if (mySeat === -1 || table.turnSeat !== mySeat || table.turnPhase !== 'draw') return;

    const leftSeat = (mySeat + 3) % 4;
    const pile = table.discards[leftSeat];
    if (!pile || pile.length === 0) {
      socket.emit('toast:error', 'Sol oyuncunun attığı taş yok!');
      return;
    }

    const taken = pile.pop();
    table.hands[mySeat].push(taken);
    table.turnPhase = 'discard';
    broadcastTableState(table);
  });

  socket.on('okey:discard_tile', ({ tableId, tileUid }) => {
    const user = activeSockets.get(socket.id);
    if (!user) return;
    const table = okeyTables.get(tableId);
    if (!table || table.status !== 'playing') return;

    const mySeat = table.seats.findIndex(s => s && s.id === user.id);
    if (mySeat === -1 || table.turnSeat !== mySeat || table.turnPhase !== 'discard') return;

    const hand = table.hands[mySeat];
    const tIdx = hand.findIndex(t => t.uid === tileUid);
    if (tIdx === -1) return;

    const [discarded] = hand.splice(tIdx, 1);
    table.discards[mySeat].push(discarded);

    table.turnSeat = (mySeat + 1) % 4;
    table.turnPhase = 'draw';
    broadcastTableState(table);
    scheduleBotTurnIfNeeded(table);
  });

  socket.on('okey:finish_hand', ({ tableId, tileUid, finishType }) => {
    const user = activeSockets.get(socket.id);
    if (!user) return;
    const table = okeyTables.get(tableId);
    if (!table || table.status !== 'playing') return;

    const mySeat = table.seats.findIndex(s => s && s.id === user.id);
    if (mySeat === -1) return;

    if (table.hands[mySeat].length < 15) {
      socket.emit('toast:error', 'Eli bitirmek için önce taş çekmelisiniz (15 taş olmalı)!');
      return;
    }

    let finishingTile = null;
    if (tileUid) {
      const idx = table.hands[mySeat].findIndex(t => t.uid === tileUid);
      if (idx !== -1) finishingTile = table.hands[mySeat].splice(idx, 1)[0];
    } else {
      finishingTile = table.hands[mySeat].pop();
    }

    const pts = finishType === 'cift' || (finishingTile && finishingTile.isOkey) ? 4 : 2;
    table.seats[mySeat].score = (table.seats[mySeat].score || 0) + pts;
    table.status = 'finished';
    table.winner = {
      username: user.username,
      seatIndex: mySeat,
      points: pts,
      finishType: finishType === 'cift' ? 'Çifte Biterek (4 Puan)' : finishingTile?.isOkey ? 'Okey Atarak (4 Puan)' : 'Normal Biterek (2 Puan)'
    };

    table.chat.push({
      sender: '🏆 SİSTEM',
      text: `Tebrikler! ${user.username} eli kazandı (${table.winner.finishType})! 🎉`,
      time: new Date().toTimeString().slice(0, 5)
    });

    broadcastTableState(table);
  });

  socket.on('okey:table_chat', ({ tableId, text }) => {
    const user = activeSockets.get(socket.id);
    if (!user || !text) return;
    if (checkProfanityAndAutoKick(socket, user, text, 'Okey Masası Sohbeti')) {
      return;
    }
    const table = okeyTables.get(tableId);
    if (!table) return;

    table.chat.push({
      sender: user.username,
      text: text.trim(),
      time: new Date().toTimeString().slice(0, 5)
    });
    if (table.chat.length > 60) table.chat = table.chat.slice(-60);
    broadcastTableState(table);
  });

  socket.on('okey:leave_table', ({ tableId }) => {
    const user = activeSockets.get(socket.id);
    if (!user) return;
    const table = okeyTables.get(tableId);
    if (!table) return;

    const idx = table.seats.findIndex(s => s && s.id === user.id);
    if (idx !== -1) {
      // Replace leaving human with a bot if game is playing so table doesn't break
      if (table.status === 'playing') {
        const botReplacement = db.presetUsers[idx % db.presetUsers.length] || {
          id: 'bot-rep-' + idx,
          username: 'BotOyuncu',
          avatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=120&auto=format&fit=crop&q=80'
        };
        table.seats[idx] = {
          id: botReplacement.id,
          username: botReplacement.username,
          avatar: botReplacement.avatar,
          isBot: true,
          score: 0
        };
        scheduleBotTurnIfNeeded(table);
      } else {
        table.seats[idx] = null;
      }
    }
    broadcastTableState(table);
  });

  // ==================== ÜYE PROFİLİ & SOSYAL DUVAR (WALL POSTS & PHOTOS) ====================
  socket.on('wall:create_post', ({ wallOwnerId, text, image, mood }) => {
    const user = activeSockets.get(socket.id);
    if (!user) return;
    if (!text && !image) return;

    if (checkProfanityAndAutoKick(socket, user, text, 'Profil Duvarı')) {
      return;
    }

    if (!db.wallPosts) db.wallPosts = [];
    const now = new Date();
    const timeStr = `Bugün ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

    const newPost = {
      id: 'wp-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5),
      wallOwnerId: wallOwnerId || user.id,
      authorId: user.id,
      authorName: user.username,
      authorAvatar: user.avatar,
      authorRank: user.rank,
      mood: mood || '✍️ Duvar Paylaşımı',
      text: (text || '').trim(),
      image: image || null,
      time: timeStr,
      likes: [],
      comments: []
    };

    db.wallPosts.unshift(newPost);
    if (db.wallPosts.length > 200) db.wallPosts = db.wallPosts.slice(0, 200);
    saveDB();

    io.emit('wall:updated', {
      wallPosts: db.wallPosts,
      userBios: db.userBios || {}
    });

    // If posted on a bot member's wall (or own wall), simulate a friendly like & comment from room bots!
    setTimeout(() => {
      const targetBot =
        db.presetUsers.find(b => b.id === wallOwnerId) ||
        db.presetUsers[Math.floor(Math.random() * db.presetUsers.length)];
      if (!targetBot) return;

      const foundPost = (db.wallPosts || []).find(p => p.id === newPost.id);
      if (!foundPost) return;

      if (!foundPost.likes.includes(targetBot.id)) {
        foundPost.likes.push(targetBot.id);
      }

      const niceComments = [
        `Harika bir paylaşım olmuş ${user.username}! 🌸👏`,
        `Çok güzel görünüyor, emeğine sağlık 🤍✨`,
        `TURKUAZ FM farkı! Keyifli sohbetler 😊🔥`
      ];
      foundPost.comments.push({
        id: 'c-' + Date.now(),
        authorName: targetBot.username,
        authorAvatar: targetBot.avatar,
        text: niceComments[Math.floor(Math.random() * niceComments.length)],
        time: new Date().toTimeString().slice(0, 5)
      });
      saveDB();
      io.emit('wall:updated', {
        wallPosts: db.wallPosts,
        userBios: db.userBios || {}
      });
    }, 2200);
  });

  socket.on('wall:like_post', ({ postId }) => {
    const user = activeSockets.get(socket.id);
    if (!user || !db.wallPosts) return;

    const post = db.wallPosts.find(p => p.id === postId);
    if (!post) return;

    if (!post.likes) post.likes = [];
    const idx = post.likes.indexOf(user.id);
    if (idx === -1) {
      post.likes.push(user.id);
    } else {
      post.likes.splice(idx, 1);
    }

    saveDB();
    io.emit('wall:updated', {
      wallPosts: db.wallPosts,
      userBios: db.userBios || {}
    });
  });

  socket.on('wall:comment_post', ({ postId, text }) => {
    const user = activeSockets.get(socket.id);
    if (!user || !text || !db.wallPosts) return;

    if (checkProfanityAndAutoKick(socket, user, text, 'Duvar Yorumu')) {
      return;
    }

    const post = db.wallPosts.find(p => p.id === postId);
    if (!post) return;

    if (!post.comments) post.comments = [];
    post.comments.push({
      id: 'c-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5),
      authorId: user.id,
      authorName: user.username,
      authorAvatar: user.avatar,
      text: text.trim(),
      time: new Date().toTimeString().slice(0, 5)
    });

    saveDB();
    io.emit('wall:updated', {
      wallPosts: db.wallPosts,
      userBios: db.userBios || {}
    });
  });

  socket.on('wall:delete_post', ({ postId }) => {
    const user = activeSockets.get(socket.id);
    if (!user || !db.wallPosts) return;

    db.wallPosts = db.wallPosts.filter(p => p.id !== postId);
    saveDB();
    io.emit('wall:updated', {
      wallPosts: db.wallPosts,
      userBios: db.userBios || {}
    });
  });

  socket.on('wall:update_bio', ({ userId, cover, bio, city, age, relationship, avatar }) => {
    const user = activeSockets.get(socket.id);
    if (!user) return;
    const targetId = userId || user.id;

    if (!db.userBios) db.userBios = {};
    db.userBios[targetId] = {
      ...(db.userBios[targetId] || { joinDate: 'Kasım 2026' }),
      cover: cover || (db.userBios[targetId] && db.userBios[targetId].cover) || 'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=1200&auto=format&fit=crop&q=80',
      bio: bio !== undefined ? bio : (db.userBios[targetId] && db.userBios[targetId].bio) || '',
      city: city !== undefined ? city : (db.userBios[targetId] && db.userBios[targetId].city) || 'Türkiye',
      age: age !== undefined ? age : (db.userBios[targetId] && db.userBios[targetId].age) || '',
      relationship: relationship !== undefined ? relationship : (db.userBios[targetId] && db.userBios[targetId].relationship) || 'Belirtilmedi'
    };

    if (avatar && typeof avatar === 'string') {
      user.avatar = avatar;
      if (targetId === 'u-root' && db.rootProfile) {
        db.rootProfile.avatar = avatar;
      }
      const pIdx = db.presetUsers.findIndex(u => u.id === targetId);
      if (pIdx !== -1) {
        db.presetUsers[pIdx].avatar = avatar;
      }
      for (const [sid, sUser] of activeSockets.entries()) {
        if (sUser.id === targetId) {
          sUser.avatar = avatar;
          io.to(sid).emit('self:updated', sUser);
        }
      }
      io.emit('state:users', getAllUsers());
    }

    saveDB();
    io.emit('wall:updated', {
      wallPosts: db.wallPosts || [],
      userBios: db.userBios
    });
  });

  // ==================== MUTUAL FRIENDSHIP & REQUEST SYSTEM ====================
  function ensureFriendDB() {
    if (!Array.isArray(db.friendships)) db.friendships = [];
    if (!Array.isArray(db.friendRequests)) db.friendRequests = [];
  }

  function areUsersFriends(idA, idB) {
    ensureFriendDB();
    return db.friendships.some(
      (f) => (f.a === idA && f.b === idB) || (f.a === idB && f.b === idA)
    );
  }

  function findAnyUserProfileById(uid) {
    if (!db.friendProfilesCache) db.friendProfilesCache = {};
    for (const u of activeSockets.values()) {
      if (u.id === uid) {
        const prof = { ...u, ...getUserLevelInfo(uid), isOnline: true };
        db.friendProfilesCache[uid] = {
          id: u.id,
          username: u.username,
          avatar: u.avatar,
          rank: u.rank || 'member',
          roleTitle: u.roleTitle || 'Üye',
          statusText: u.statusText || ''
        };
        return prof;
      }
    }
    if (uid === 'u-root' && db.rootProfile) {
      return { ...db.rootProfile, ...getUserLevelInfo(uid), isOnline: false };
    }
    const preset = (db.presetUsers || []).find(u => u.id === uid);
    if (preset) return { ...preset, ...getUserLevelInfo(uid), isOnline: false };
    if (db.friendProfilesCache[uid]) {
      return { ...db.friendProfilesCache[uid], ...getUserLevelInfo(uid), isOnline: false };
    }
    return null;
  }

  function getUserFriendState(userId) {
    ensureFriendDB();
    const friends = [];
    db.friendships.forEach((f) => {
      if (f.a === userId) friends.push(f.b);
      else if (f.b === userId) friends.push(f.a);
    });
    const friendProfiles = friends
      .map(fid => findAnyUserProfileById(fid))
      .filter(Boolean);
    const incomingRequests = db.friendRequests.filter((r) => r.toId === userId);
    const outgoingRequests = db.friendRequests
      .filter((r) => r.fromId === userId)
      .map((r) => r.toId);
    return { friends, friendProfiles, incomingRequests, outgoingRequests, allFriendships: db.friendships };
  }

  function emitFriendStateToUser(userId) {
    const fState = getUserFriendState(userId);
    for (const [sid, u] of activeSockets.entries()) {
      if (u.id === userId) {
        io.to(sid).emit('friend:state', fState);
      }
    }
  }

  socket.on('friend:sync_local', ({ friends = [], profiles = [] } = {}) => {
    const user = activeSockets.get(socket.id);
    if (!user || !Array.isArray(friends)) return;
    ensureFriendDB();
    if (!db.friendProfilesCache) db.friendProfilesCache = {};
    profiles.forEach((p) => {
      if (p && p.id && !db.friendProfilesCache[p.id]) {
        db.friendProfilesCache[p.id] = p;
      }
    });
    let changed = false;
    friends.forEach((fid) => {
      if (!fid || fid === user.id) return;
      if (!areUsersFriends(user.id, fid)) {
        db.friendships.push({ a: user.id, b: fid, since: new Date().toISOString() });
        changed = true;
      }
    });
    if (changed) {
      saveDB();
    }
  });

  socket.on('friend:request', ({ targetUserId }) => {
    const user = activeSockets.get(socket.id);
    if (!user || !targetUserId || targetUserId === user.id) return;
    ensureFriendDB();

    if (areUsersFriends(user.id, targetUserId)) {
      socket.emit('toast:info', 'Bu kullanıcı ile zaten arkadaşsınız.');
      return;
    }

    if (isBlockedBy(targetUserId, user.id) || isBlockedBy(user.id, targetUserId)) {
      socket.emit('toast:error', '🚫 Engelleme nedeniyle arkadaşlık isteği gönderilemez.');
      return;
    }

    // If the target already sent us a request, accept it automatically!
    const reverseReq = db.friendRequests.find(
      (r) => r.fromId === targetUserId && r.toId === user.id
    );
    if (reverseReq) {
      db.friendRequests = db.friendRequests.filter((r) => r.id !== reverseReq.id);
      db.friendships.push({ a: user.id, b: targetUserId, createdAt: Date.now() });
      saveDB();
      emitFriendStateToUser(user.id);
      emitFriendStateToUser(targetUserId);
      socket.emit('toast:success', `🤝 ${reverseReq.fromName} ile artık arkadaşsınız!`);
      for (const [sid, u] of activeSockets.entries()) {
        if (u.id === targetUserId) {
          io.to(sid).emit('toast:success', `🤝 ${user.username} arkadaşlık isteğinizi kabul etti!`);
        }
      }
      return;
    }

    const exists = db.friendRequests.find(
      (r) => r.fromId === user.id && r.toId === targetUserId
    );
    if (exists) {
      socket.emit('toast:info', '⏳ Arkadaşlık isteğiniz zaten gönderildi, karşı tarafın onayı bekleniyor.');
      return;
    }

    const targetUser = getAllUsers().find((u) => u.id === targetUserId);
    const reqObj = {
      id: 'freq-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      fromId: user.id,
      fromName: user.username,
      fromAvatar: user.avatar,
      toId: targetUserId,
      toName: targetUser ? targetUser.username : 'Üye',
      createdAt: Date.now()
    };

    db.friendRequests.push(reqObj);
    saveDB();
    emitFriendStateToUser(user.id);
    emitFriendStateToUser(targetUserId);
    socket.emit('toast:success', `📨 ${reqObj.toName} kullanıcısına arkadaşlık isteği gönderildi. Kabul edince özellikler açılacak.`);

    for (const [sid, u] of activeSockets.entries()) {
      if (u.id === targetUserId) {
        io.to(sid).emit('toast:info', `🤝 ${user.username} size arkadaşlık isteği gönderdi!`);
      }
    }
  });

  socket.on('friend:accept', ({ requestId }) => {
    const user = activeSockets.get(socket.id);
    if (!user || !requestId) return;
    ensureFriendDB();

    const reqObj = db.friendRequests.find(
      (r) => r.id === requestId && r.toId === user.id
    );
    if (!reqObj) return;

    db.friendRequests = db.friendRequests.filter((r) => r.id !== requestId);
    if (!areUsersFriends(reqObj.fromId, reqObj.toId)) {
      db.friendships.push({ a: reqObj.fromId, b: reqObj.toId, createdAt: Date.now() });
    }
    saveDB();

    emitFriendStateToUser(reqObj.fromId);
    emitFriendStateToUser(reqObj.toId);
    socket.emit('toast:success', `🤝 ${reqObj.fromName} ile artık arkadaşsınız! Özel mesaj ve arama açıldı.`);
    for (const [sid, u] of activeSockets.entries()) {
      if (u.id === reqObj.fromId) {
        io.to(sid).emit('toast:success', `🎉 ${user.username} arkadaşlık isteğinizi kabul etti! Özel mesaj ve arama artık aktif.`);
      }
    }
  });

  socket.on('friend:decline', ({ requestId }) => {
    const user = activeSockets.get(socket.id);
    if (!user || !requestId) return;
    ensureFriendDB();

    const reqObj = db.friendRequests.find(
      (r) => r.id === requestId && r.toId === user.id
    );
    if (!reqObj) return;

    db.friendRequests = db.friendRequests.filter((r) => r.id !== requestId);
    saveDB();
    emitFriendStateToUser(reqObj.fromId);
    emitFriendStateToUser(reqObj.toId);
    socket.emit('toast:info', `${reqObj.fromName} arkadaşlık isteği reddedildi.`);
  });

  socket.on('friend:remove', ({ targetUserId }) => {
    const user = activeSockets.get(socket.id);
    if (!user || !targetUserId) return;
    ensureFriendDB();

    db.friendships = db.friendships.filter(
      (f) => !((f.a === user.id && f.b === targetUserId) || (f.a === targetUserId && f.b === user.id))
    );
    saveDB();
    emitFriendStateToUser(user.id);
    emitFriendStateToUser(targetUserId);
    socket.emit('toast:info', 'Arkadaşlıktan çıkarıldı.');
  });

  // ==================== USER BLOCK / UNBLOCK ====================
  socket.on('user:block_toggle', ({ targetUserId }) => {
    const user = activeSockets.get(socket.id);
    if (!user || !targetUserId || targetUserId === user.id) return;

    const target = getAllUsers().find(u => u.id === targetUserId);
    if (target && isProtectedRank(target.rank)) {
      socket.emit('toast:error', '🛡️ Admin (Root) ve Site Sahibi engellenemez!');
      return;
    }
    if (target && isStaffRank(target.rank) && !isStaffRank(user.rank)) {
      socket.emit('toast:error', '🛡️ Yetkili kullanıcılar engellenemez!');
      return;
    }

    ensureBlockDB();
    const list = getUserBlockedList(user.id);
    if (list.includes(targetUserId)) {
      db.userBlocks[user.id] = list.filter(id => id !== targetUserId);
      saveDB();
      socket.emit('block:state', { blockedUsers: db.userBlocks[user.id] });
      socket.emit('toast:info', `✅ ${target ? target.username : 'Kullanıcı'} engeli kaldırıldı.`);
    } else {
      db.userBlocks[user.id] = [...list, targetUserId];
      // Also remove friendship if they were friends
      ensureFriendDB();
      db.friendships = db.friendships.filter(
        f => !((f.a === user.id && f.b === targetUserId) || (f.a === targetUserId && f.b === user.id))
      );
      db.friendRequests = db.friendRequests.filter(
        r => !((r.fromId === user.id && r.toId === targetUserId) || (r.fromId === targetUserId && r.toId === user.id))
      );
      saveDB();
      socket.emit('block:state', { blockedUsers: db.userBlocks[user.id] });
      emitFriendStateToUser(user.id);
      emitFriendStateToUser(targetUserId);
      socket.emit('toast:info', `🚫 ${target ? target.username : 'Kullanıcı'} engellendi. Mesajları artık size görünmeyecek.`);
    }
  });

  socket.on('user:keepalive', () => {
    // Keep idle users connected through Render proxy
  });

  socket.on('disconnect', () => {
    const user = activeSockets.get(socket.id);
    activeSockets.delete(socket.id);
    if (user) {
      // Cache friend profile so offline friends NEVER disappear from friends list
      if (!db.friendProfilesCache) db.friendProfilesCache = {};
      db.friendProfilesCache[user.id] = {
        id: user.id,
        username: user.username,
        avatar: user.avatar,
        rank: user.rank || 'member',
        roleTitle: user.roleTitle || 'Üye',
        statusText: user.statusText || ''
      };
      saveDB();
      io.emit('state:users', getAllUsers());
      // Refresh friend state for any online friends of the disconnected user
      ensureFriendDB();
      db.friendships.forEach((f) => {
        if (f.a === user.id) emitFriendStateToUser(f.b);
        else if (f.b === user.id) emitFriendStateToUser(f.a);
      });
    }
  });
});

// Health endpoint for Render.com keep-awake pings
app.get('/health', (req, res) => {
  res.status(200).json({ ok: true, uptime: process.uptime(), users: getAllUsers().length });
});

const PORT = process.env.PORT || 3050;
server.listen(PORT, () => {
  console.log(`====================================================`);
  console.log(`🎙️ MOBİLDETEK SESLİ & KAMERALI SOHBET PANELİ AKTİF`);
  console.log(`🌐 Adres: http://localhost:${PORT}`);
  console.log(`👑 Yönetim Paneli: Sağ üst [Root] veya Sol [⚙️] ikonu`);
  console.log(`====================================================`);

  // Self-ping every 10 minutes to prevent Render.com free tier from sleeping
  const keepAliveUrl = process.env.RENDER_EXTERNAL_URL || 'https://turkuaz-sohbet.onrender.com';
  setInterval(() => {
    fetch(`${keepAliveUrl}/health`).catch(() => {});
  }, 10 * 60 * 1000);
});
