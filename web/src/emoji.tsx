const groups: [string, string][] = [
  ['Smileys', '😀 😃 😄 😁 😆 😅 😂 🤣 😊 😇 🙂 😉 😌 😍 🥰 😘 😋 😜 🤪 😎 🤩 🥳 😏 😔 😢 😭 😤 😡 🤯 😳 😱 😨 🤔 🤫 🤭 🙄 😴 🤐 🤒 😈 💀 🤡 👻'],
  ['Hands and hearts', '👍 👎 👌 ✌️ 🤞 🤟 🤙 👋 👏 🙌 🙏 🤝 💪 👊 ✊ 👉 👈 👆 👇 ❤️ 🧡 💛 💚 💙 💜 🖤 🤍 💔 💯 💥 ✨ ⭐'],
  ['Gaming and deals', '🎮 🕹️ 🏆 🥇 🥈 🥉 🎯 🔫 💣 🛡️ 🪖 🪂 🚁 🏎️ 🚗 🔥 ⚡ 👑 💎 💰 💸 🎁 🏷️ 🛒 📦 ✅ ❌ ⚠️ 🔒 🔔 📢 📈'],
  ['Everyday', '🎉 🎂 🍕 🍔 🍿 ☕ 🥤 🌙 ☀️ 🌧️ 🌈 🏏 ⚽ 🎵 📷 📱 💻 ⏰ 📍 ✈️ 🏠 🇮🇳'],
];
export default (p: { onPick: (emoji: string) => void }) => (
  <div class="emoji" onPointerDown={(e) => e.preventDefault()}>
    {groups.map(([name, list]) => <section><h3>{name}</h3><div>{list.split(' ').map((e) => <button type="button" onClick={() => p.onPick(e)}>{e}</button>)}</div></section>)}
  </div>
);
