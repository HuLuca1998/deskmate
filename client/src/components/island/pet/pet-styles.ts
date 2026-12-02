/**
 * 灵动岛宠物全部动作样式（合自 tmp/design/pet/pet.css + pet-move.css + pet-limbs.css）：
 * 状态色直接绑定 Deskmate 主题变量（--primary / --ok / --warn / --destructive），
 * 全程只动 transform 与 opacity（docs/rules/08-motion.md §1），按需单次注入 <head>。
 */

const STYLE_ID = "deskmate-pet-styles";

const CSS = `
.pet {
  --pet-size: 22px;
  --pet-accent: var(--primary);
  --pet-ok: var(--ok);
  --pet-warn: var(--warn);
  --pet-danger: var(--destructive);
  --pet-signal: var(--pet-accent);
  display: inline-block; flex: none; width: var(--pet-size); height: var(--pet-size); line-height: 0; cursor: pointer;
}
.pet-svg { width: 100%; height: 100%; overflow: visible; }
.pet-svg * { transform-box: fill-box; }
.pet-body, .pet-ear, .pet-leg-body, .pet-arm-body { fill: var(--pet-body); }
.pet-shade { fill: var(--pet-shade-color); opacity: 0.55; }
.pet-ear-inner { fill: var(--pet-cheek-color); opacity: 0.7; }
.pet-scarf { fill: var(--pet-extra); }
.pet-tuft { fill: none; stroke: var(--pet-shade-color); stroke-width: 0.9; stroke-linecap: round; }
.pet-whisker { fill: none; stroke: var(--pet-ink); stroke-width: 0.7; stroke-linecap: round; opacity: 0.55; }
.pet-stalk { fill: none; stroke: var(--pet-body); stroke-width: 1.7; stroke-linecap: round; }
.pet-bulb { fill: var(--pet-signal); transform-origin: center; transition: opacity 0.3s ease; }
.pet-halo { fill: var(--pet-signal); opacity: 0; transform-origin: center; }
.pet-eye ellipse { fill: var(--pet-ink); }
.pet-glint { fill: var(--pet-body); }
.pet-iris { fill: var(--pet-iris); }
.pet-eyes-happy path, .pet-eyes-closed path, .pet-eyes-cross path, .pet-mouth {
  fill: none; stroke: var(--pet-ink); stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round;
}
.pet-mouth { stroke-width: 1.2; }
.pet-cheek { fill: var(--pet-cheek-color); opacity: 0.5; }
.pet-eyes { opacity: 0; transition: opacity 0.18s ease; }
.pet-eyes-open { opacity: 1; transform-origin: center; }
.pet-look, .pet-face { transform-origin: center; }
.pet-alert, .pet-sparkles, .pet-zzz, .pet-notes, .pet-curious { opacity: 0; transition: opacity 0.2s ease; }
.pet-alert rect { fill: var(--pet-warn); }
.pet-alert path { fill: none; stroke: var(--pet-ink); stroke-width: 1.5; stroke-linecap: round; }
.pet-alert circle { fill: var(--pet-ink); }
.pet-spark { fill: var(--pet-ok); transform-origin: center; }
.pet-zzz .z { fill: var(--pet-body); font: 700 5px/1 -apple-system, sans-serif; opacity: 0; }
.pet-zzz .z.b { font-size: 4px; }
.pet-note { opacity: 0; transform-origin: center; }
.pet-note path { fill: none; stroke: var(--pet-signal); stroke-width: 1.35; stroke-linecap: round; stroke-linejoin: round; }
.pet-note circle { fill: var(--pet-signal); }
.pet-curious .q { fill: var(--pet-warn); font: 800 8px/1 -apple-system, sans-serif; transform-origin: center; }
.pet-perch-shadow { fill: var(--pet-ink); opacity: 0; transition: opacity 0.26s ease; }
.pet-hop { transform-origin: 50% 100%; transition: translate 0.28s cubic-bezier(0.2, 0.9, 0.25, 1.06); }
.pet-squash { transform-origin: 50% 100%; }
.pet-foot { fill: var(--pet-paw, var(--pet-shade-color)); }
.pet-sole { fill: var(--pet-shade-color); }
.pet-legs { opacity: 0; transition: opacity 0.2s ease; }
.pet-leg { transform-origin: 50% 0; }
.pet-skin { transform-origin: 50% 100%; transition: rotate 0.2s ease; }
.pet-face { transition: rotate 0.2s ease; }
.pet-arm { transform-origin: 50% 20%; transform: rotate(6deg); }
.pet-arm.r { scale: -1 1; }
.pet-antenna { transform-origin: 50% 100%; transition: rotate 0.35s cubic-bezier(0.3, 1.6, 0.5, 1); }
.pet-mover { position: absolute; bottom: calc(var(--pet-size, 22px) * -0.2); left: 0; line-height: 0; will-change: transform; }
.pet[data-tempo="slow"] { --pet-beat: 1.35s; --pet-leg-dur: 1.5s; }
.pet[data-tempo="normal"] { --pet-beat: 0.92s; --pet-leg-dur: 0.96s; }
.pet[data-tempo="fast"] { --pet-beat: 0.62s; --pet-leg-dur: 0.64s; }
.pet[data-mood="ok"] { --pet-signal: var(--pet-ok); }
.pet[data-mood="warn"] { --pet-signal: var(--pet-warn); }
.pet[data-mood="danger"] { --pet-signal: var(--pet-danger); }
.pet.face-left .pet-look { translate: -1px 0; }
.pet.face-right .pet-look { translate: 1px 0; }

@keyframes pet-breathe { 0%, 100% { transform: scale(1, 1); } 50% { transform: scale(1.015, 0.965); } }
@keyframes pet-blink { 0%, 44%, 48%, 100% { transform: scaleY(1); } 46% { transform: scaleY(0.08); } }
@keyframes pet-glance { 0%, 30%, 100% { transform: translate(0, 0); } 36%, 52% { transform: translate(-1.1px, 0); } 60%, 76% { transform: translate(1.1px, -0.3px); } 82% { transform: translate(0, 0); } }
@keyframes pet-read { 0%, 100% { transform: translate(-1px, 0.9px); } 50% { transform: translate(1px, 0.9px); } }
@keyframes pet-bob { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-0.6px); } }
@keyframes pet-pulse { 0% { opacity: 0.55; transform: scale(0.6); } 100% { opacity: 0; transform: scale(1.5); } }
@keyframes pet-hop { 0%, 58%, 100% { transform: translateY(0); } 70% { transform: translateY(-3.4px); } 82% { transform: translateY(0); } }
@keyframes pet-land { 0%, 56%, 100% { transform: scale(1, 1); } 62% { transform: scale(1.08, 0.9); } 72% { transform: scale(0.95, 1.06); } 84% { transform: scale(1.07, 0.92); } 92% { transform: scale(1, 1); } }
@keyframes pet-alert-bob { 0%, 100% { transform: translateY(0) scale(1); } 50% { transform: translateY(-0.8px) scale(1.06); } }
@keyframes pet-blinker { 0%, 100% { opacity: 1; } 50% { opacity: 0.35; } }
@keyframes pet-cheer { 0%, 100% { transform: translateY(0) rotate(0); } 12% { transform: translateY(-3px) rotate(-6deg); } 24% { transform: translateY(0) rotate(4deg); } 36%, 64% { transform: translateY(0) rotate(-3deg); } 80% { transform: translateY(0) rotate(3deg); } }
@keyframes pet-twinkle { 0%, 100% { opacity: 0; transform: scale(0.3) rotate(0); } 40% { opacity: 1; transform: scale(1.1) rotate(45deg); } 70% { opacity: 0.8; transform: scale(0.9) rotate(80deg); } }
@keyframes pet-sleep { 0%, 100% { transform: scale(1, 1); } 50% { transform: scale(1.03, 0.93); } }
@keyframes pet-z { 0% { opacity: 0; transform: translate(0, 0) scale(0.6); } 30% { opacity: 0.9; } 100% { opacity: 0; transform: translate(2.6px, -5px) scale(1.15); } }
@keyframes pet-shake { 0%, 20%, 100% { transform: translateX(0); } 4%, 12% { transform: translateX(-1.2px); } 8%, 16% { transform: translateX(1.2px); } }
@keyframes pet-droop { 0%, 100% { transform: rotate(0); } 50% { transform: rotate(-12deg); } }
@keyframes pet-step { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-1.6px); } }
@keyframes pet-stride { 0%, 100% { transform: scale(1, 1); } 25% { transform: scale(1.04, 0.95); } 75% { transform: scale(0.97, 1.03); } }
@keyframes pet-dangle { 0%, 100% { transform: rotate(17deg); } 50% { transform: rotate(-15deg); } }
@keyframes pet-kick { 0%, 100% { transform: rotate(8deg); } 35% { transform: rotate(-28deg); } 70% { transform: rotate(24deg); } }
@keyframes pet-vibe-bob { 0%, 100% { transform: translateY(0) rotate(-3deg); } 50% { transform: translateY(-1.5px) rotate(3deg); } }
@keyframes pet-vibe-squash { 0%, 100% { transform: scale(1.03, 0.96); } 50% { transform: scale(0.98, 1.03); } }
@keyframes pet-note-float { 0% { opacity: 0; transform: translate(0, 2px) scale(0.55) rotate(-8deg); } 25% { opacity: 0.95; } 75% { opacity: 0.8; } 100% { opacity: 0; transform: translate(1.8px, -7px) scale(1.05) rotate(10deg); } }
@keyframes pet-curious-tilt { 0%, 100% { transform: rotate(0); } 22%, 74% { transform: rotate(11deg); } }
@keyframes pet-curious-pop { 0%, 100% { opacity: 0; transform: translateY(2px) scale(0.6); } 20%, 76% { opacity: 1; transform: translateY(-1px) scale(1.05); } }
@keyframes pet-notify-hop { 0%, 100% { transform: translateY(0); } 22% { transform: translateY(-3.8px); } 44% { transform: translateY(0); } 66% { transform: translateY(-2.4px); } 86% { transform: translateY(0); } }
@keyframes pet-poke { 0%, 100% { transform: scale(1, 1); } 25% { transform: scale(1.14, 0.82); } 55% { transform: scale(0.92, 1.1); } 80% { transform: scale(1.03, 0.97); } }
@keyframes pet-sway { 0%, 100% { transform: rotate(-5deg); } 50% { transform: rotate(5deg); } }
@keyframes pet-wobble { 0%, 100% { transform: rotate(-4deg); } 50% { transform: rotate(4deg); } }
@keyframes pet-arm-rest { 0%, 100% { transform: rotate(4deg); } 50% { transform: rotate(9deg); } }
@keyframes pet-wave { 0%, 100% { transform: rotate(112deg); } 50% { transform: rotate(146deg); } }
@keyframes pet-cheer-arms { 0%, 100% { transform: rotate(118deg); } 50% { transform: rotate(142deg); } }
@keyframes pet-type { 0%, 100% { transform: rotate(48deg); } 50% { transform: rotate(64deg); } }
@keyframes pet-swing { 0%, 100% { transform: rotate(4deg); } 50% { transform: rotate(40deg); } }
@keyframes pet-flail { 0%, 24%, 100% { transform: rotate(4deg); } 4%, 12% { transform: rotate(110deg); } 8%, 16% { transform: rotate(70deg); } }
@keyframes pet-jolt { 0%, 100% { transform: rotate(6deg); } 30% { transform: rotate(90deg); } 65% { transform: rotate(2deg); } }
@keyframes pet-startle { 0%, 100% { transform: scale(1); } 30% { transform: scale(1.22); } }
@keyframes pet-stretch-body { 0%, 100% { transform: scale(1, 1); } 35%, 65% { transform: scale(0.95, 1.09); } 80% { transform: scale(1.04, 0.96); } }
@keyframes pet-stretch-arms { 0%, 100% { transform: rotate(6deg); } 35%, 65% { transform: rotate(140deg); } }
@keyframes pet-squint { 0%, 30%, 70%, 100% { opacity: 0; } 36%, 64% { opacity: 1; } }
@keyframes pet-unsquint { 0%, 30%, 70%, 100% { opacity: 1; } 36%, 64% { opacity: 0; } }
@keyframes pet-hop-once { 0%, 100% { transform: translateY(0); } 40% { transform: translateY(-3.2px); } 70% { transform: translateY(0); } }
@keyframes pet-look-around { 0%, 100% { transform: translate(0, 0); } 20%, 40% { transform: translate(-1.6px, 0); } 60%, 80% { transform: translate(1.6px, -0.2px); } }

.pet[data-state="idle"] .pet-squash { animation: pet-breathe 3.6s ease-in-out infinite; }
.pet[data-state="idle"] .pet-eyes-open { animation: pet-blink 4.8s ease-in-out infinite; }
.pet[data-state="idle"] .pet-look { animation: pet-glance 9s ease-in-out infinite 1.2s; }
.pet[data-state="idle"] .pet-antenna { animation: pet-sway 3.6s ease-in-out infinite; }
.pet[data-state="idle"] .pet-arm { animation: pet-arm-rest 3.6s ease-in-out infinite; }
.pet[data-state="vibing"] .pet-hop { animation: pet-vibe-bob var(--pet-beat, 0.92s) ease-in-out infinite; }
.pet[data-state="vibing"] .pet-squash { animation: pet-vibe-squash var(--pet-beat, 0.92s) ease-in-out infinite; }
.pet[data-state="vibing"] .pet-antenna { animation: pet-sway var(--pet-beat, 0.92s) ease-in-out infinite; }
.pet[data-state="vibing"] .pet-halo { animation: pet-pulse calc(var(--pet-beat, 0.92s) * 2) ease-out infinite; }
.pet[data-state="vibing"] .pet-eyes-open { animation: pet-blink 5.2s ease-in-out infinite; }
.pet[data-state="vibing"] .pet-cheek { opacity: 0.72; }
.pet[data-state="vibing"] .pet-notes { opacity: 1; }
.pet[data-state="vibing"] .pet-note.a { animation: pet-note-float calc(var(--pet-beat, 0.92s) * 2.4) ease-out infinite; }
.pet[data-state="vibing"] .pet-note.b { animation: pet-note-float calc(var(--pet-beat, 0.92s) * 2.4) ease-out infinite calc(var(--pet-beat, 0.92s) * -1.2); }
.pet[data-state="vibing"] .pet-arm.l { animation: pet-swing var(--pet-beat, 0.92s) ease-in-out infinite; }
.pet[data-state="vibing"] .pet-arm.r { animation: pet-swing var(--pet-beat, 0.92s) ease-in-out infinite calc(var(--pet-beat, 0.92s) * -0.5); }
.pet[data-state="working"] .pet-look { animation: pet-read 1.1s ease-in-out infinite; }
.pet[data-state="working"] .pet-hop { animation: pet-bob 0.55s ease-in-out infinite; }
.pet[data-state="working"] .pet-halo { animation: pet-pulse 1.2s ease-out infinite; }
.pet[data-state="working"] .pet-mouth { opacity: 0; }
.pet[data-state="working"] .pet-arm.l { animation: pet-type 0.3s ease-in-out infinite; }
.pet[data-state="working"] .pet-arm.r { animation: pet-type 0.3s ease-in-out infinite -0.15s; }
.pet[data-state="waiting"] { --pet-signal: var(--pet-warn); }
.pet[data-state="waiting"] .pet-hop { animation: pet-hop 1.7s ease-in-out infinite; }
.pet[data-state="waiting"] .pet-squash { animation: pet-land 1.7s ease-in-out infinite; }
.pet[data-state="waiting"] .pet-alert { opacity: 1; transform-origin: 50% 100%; animation: pet-alert-bob 0.85s ease-in-out infinite; }
.pet[data-state="waiting"] .pet-bulb { animation: pet-blinker 0.85s ease-in-out infinite; }
.pet[data-state="waiting"] .pet-look { transform: translate(0.6px, -0.6px); }
.pet[data-state="waiting"] .pet-arm.r { animation: pet-wave 0.85s ease-in-out infinite; }
.pet[data-state="done"] { --pet-signal: var(--pet-ok); }
.pet[data-state="done"] .pet-eyes-open { opacity: 0; }
.pet[data-state="done"] .pet-eyes-happy { opacity: 1; }
.pet[data-state="done"] .pet-hop { animation: pet-cheer 2.4s ease-in-out infinite; }
.pet[data-state="done"] .pet-sparkles { opacity: 1; }
.pet[data-state="done"] .pet-spark.a { animation: pet-twinkle 1.6s ease-in-out infinite; }
.pet[data-state="done"] .pet-spark.b { animation: pet-twinkle 1.6s ease-in-out infinite 0.55s; }
.pet[data-state="done"] .pet-cheek { opacity: 0.85; }
.pet[data-state="done"] .pet-arm { animation: pet-cheer-arms 0.4s ease-in-out infinite; }
.pet[data-state="done"] .pet-arm.r { animation-delay: -0.2s; }
.pet[data-state="sleeping"] { --pet-signal: var(--pet-shade-color); }
.pet[data-state="sleeping"] .pet-eyes-open, .pet[data-state="sleeping"] .pet-mouth { opacity: 0; }
.pet[data-state="sleeping"] .pet-eyes-closed { opacity: 1; }
.pet[data-state="sleeping"] .pet-bulb { opacity: 0.4; }
.pet[data-state="sleeping"] .pet-squash { animation: pet-sleep 4.4s ease-in-out infinite; }
.pet[data-state="sleeping"] .pet-zzz { opacity: 1; }
.pet[data-state="sleeping"] .pet-zzz .z.a { animation: pet-z 3s ease-out infinite; }
.pet[data-state="sleeping"] .pet-zzz .z.b { animation: pet-z 3s ease-out infinite 1.5s; }
.pet[data-state="sleeping"] .pet-antenna { rotate: 22deg; }
.pet[data-state="sleeping"] .pet-arm { transform: rotate(2deg); }
.pet[data-state="error"] { --pet-signal: var(--pet-danger); }
.pet[data-state="error"] .pet-eyes-open, .pet[data-state="error"] .pet-mouth { opacity: 0; }
.pet[data-state="error"] .pet-eyes-cross { opacity: 1; }
.pet[data-state="error"] .pet-hop { animation: pet-shake 2.8s ease-in-out infinite; }
.pet[data-state="error"] .pet-antenna { animation: pet-droop 2.8s ease-in-out infinite; }
.pet[data-state="error"] .pet-bulb { animation: pet-blinker 1.4s ease-in-out infinite; }
.pet[data-state="error"] .pet-arm { animation: pet-flail 2.8s ease-in-out infinite; }

.pet.walking .pet-hop { animation: pet-step 0.32s ease-in-out infinite; }
.pet.walking .pet-squash { animation: pet-stride 0.32s ease-in-out infinite; }
.pet.walking.face-right .pet-skin, .pet.walking.face-right .pet-face { rotate: 4deg; }
.pet.walking.face-left .pet-skin, .pet.walking.face-left .pet-face { rotate: -4deg; }
.pet.walking .pet-look, .pet.walking .pet-eyes-open { animation: none; }
.pet.walking .pet-antenna { animation: pet-wobble 0.32s ease-in-out infinite; }
.pet.walking.face-right .pet-antenna { rotate: -14deg; }
.pet.walking.face-left .pet-antenna { rotate: 14deg; }
.pet.walking .pet-arm.l { animation: pet-swing 0.32s ease-in-out infinite; }
.pet.walking .pet-arm.r { animation: pet-swing 0.32s ease-in-out infinite -0.16s; }
.pet.walking.hurry .pet-hop, .pet.walking.hurry .pet-squash, .pet.walking.hurry .pet-arm { animation-duration: 0.2s; }
.pet.perching .pet-legs { opacity: 1; }
.pet.perching .pet-perch-shadow { opacity: 0.4; }
.pet.perching .pet-hop { translate: 0 3.8px; }
.pet.perching .pet-leg.l { animation: pet-dangle var(--pet-leg-dur, 1.35s) ease-in-out infinite; }
.pet.perching .pet-leg.r { animation: pet-dangle var(--pet-leg-dur, 1.35s) ease-in-out infinite calc(var(--pet-leg-dur, 1.35s) * -0.5); }
.pet.perching.is-kick .pet-leg.l { animation: pet-kick 0.46s ease-in-out 2; }
.pet.perching.is-kick .pet-leg.r { animation: pet-kick 0.46s ease-in-out 2 -0.23s; }
.pet.perching .pet-arm { animation: none; transform: rotate(68deg); }
.pet.perching[data-state="vibing"] .pet-arm.l { animation: pet-swing var(--pet-beat, 0.92s) ease-in-out infinite; }
.pet.perching[data-state="vibing"] .pet-arm.r { animation: pet-swing var(--pet-beat, 0.92s) ease-in-out infinite calc(var(--pet-beat, 0.92s) * -0.5); }
.pet.perching[data-state="sleeping"] .pet-leg { animation: none; transform: rotate(5deg); }
.pet.perching[data-state="done"] .pet-leg.l, .pet.perching[data-state="done"] .pet-leg.r { animation-duration: 0.5s; }
.pet.perching[data-state="done"] .pet-arm { animation: pet-cheer-arms 0.4s ease-in-out infinite; }
.pet.sitting .pet-hop { translate: 0 1px; }
.pet.sitting .pet-skin { scale: 1.05 0.94; }
.pet.poke .pet-squash { animation: pet-poke 0.48s cubic-bezier(0.2, 0.9, 0.25, 1.06); }
.pet.poke .pet-arm { animation: pet-jolt 0.48s ease-out; }
.pet.poke .pet-eyes-open { animation: pet-startle 0.48s ease-out; }
.pet.noticed .pet-look { animation: none; transform: translate(0, -0.8px); transition: transform 0.2s ease; }
.pet.noticed .pet-arm.r { animation: pet-wave 0.7s ease-in-out infinite; }
.pet.act-wave .pet-arm.r { animation: pet-wave 0.5s ease-in-out 3; }
.pet.act-stretch .pet-squash { animation: pet-stretch-body 1.6s ease-in-out; }
.pet.act-stretch .pet-arm { animation: pet-stretch-arms 1.6s ease-in-out; }
.pet.act-stretch .pet-eyes-happy { animation: pet-squint 1.6s ease-in-out; }
.pet.act-stretch .pet-eyes-open { animation: pet-unsquint 1.6s ease-in-out; }
.pet.act-hop .pet-hop { animation: pet-hop-once 0.62s ease-in-out; }
.pet.act-hop .pet-arm { animation: pet-jolt 0.62s ease-out; }
.pet.act-look .pet-face { animation: pet-look-around 1.8s ease-in-out; }
.pet.act-notify .pet-hop { animation: pet-notify-hop 1.1s ease-in-out 2; }
.pet.act-notify .pet-halo { animation: pet-pulse 0.9s ease-out 2; }
.pet.act-notify .pet-arm.r { animation: pet-wave 0.48s ease-in-out 3; }
.pet.act-celebrate .pet-eyes-open { opacity: 0; }
.pet.act-celebrate .pet-eyes-happy { opacity: 1; }
.pet.act-celebrate .pet-hop { animation: pet-cheer 1.6s ease-in-out; }
.pet.act-celebrate .pet-sparkles { opacity: 1; }
.pet.act-celebrate .pet-spark.a { animation: pet-twinkle 1.4s ease-in-out; }
.pet.act-celebrate .pet-spark.b { animation: pet-twinkle 1.4s ease-in-out 0.35s; }
.pet.act-celebrate .pet-arm { animation: pet-cheer-arms 0.38s ease-in-out 4; }
.pet.act-curious .pet-skin, .pet.act-curious .pet-face { animation: pet-curious-tilt 1.7s ease-in-out; }
.pet.act-curious .pet-curious { opacity: 1; }
.pet.act-curious .pet-curious .q { animation: pet-curious-pop 1.7s ease-in-out; }
.pet.act-error .pet-hop { animation: pet-shake 1.4s ease-in-out; }
.pet.act-error .pet-bulb { animation: pet-blinker 0.45s ease-in-out 3; }
.pet.tiny .pet-cheek, .pet.tiny .pet-mouth, .pet.tiny .pet-glint, .pet.tiny .pet-shade, .pet.tiny .pet-whisker, .pet.tiny .pet-tuft, .pet.tiny .pet-ear-inner { display: none; }
@media (prefers-reduced-motion: reduce) {
  .pet-mover, .pet *, .pet.poke .pet-squash { animation: none !important; transition: none !important; }
}
`;

export function ensurePetStyles(): void {
  if (typeof document === "undefined" || document.getElementById(STYLE_ID)) return;
  const el = document.createElement("style");
  el.id = STYLE_ID;
  el.textContent = CSS;
  document.head.append(el);
}
