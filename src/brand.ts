// Single source of truth for the TailWatch mark, used by the wallet card.
export const DEFS_SVG = `
<defs>
  <linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#9945FF"/><stop offset="1" stop-color="#14F195"/></linearGradient>
  <linearGradient id="bars" gradientUnits="userSpaceOnUse" x1="244" y1="0" x2="408" y2="0"><stop offset="0" stop-color="#9945FF"/><stop offset="1" stop-color="#14F195"/></linearGradient>
  <radialGradient id="bg" cx="50%" cy="40%" r="85%"><stop offset="0" stop-color="#1A2556"/><stop offset="1" stop-color="#070B1A"/></radialGradient>
  <radialGradient id="glow" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#9945FF" stop-opacity="0.35"/><stop offset="1" stop-color="#9945FF" stop-opacity="0"/></radialGradient>
  <clipPath id="irisClip"><circle cx="320" cy="320" r="116"/></clipPath>
</defs>`;

/** The eye-with-long-tail mark, drawn in a 640x640 space. Scale and translate it where you use it. */
export const MARK_INNER = `
  <circle cx="320" cy="320" r="270" fill="url(#glow)"/>
  <path d="M 70 320 Q 320 110 570 320 Q 320 530 70 320 Z" fill="#0A1030" fill-opacity="0.85" stroke="url(#g)" stroke-width="16" stroke-linejoin="round"/>
  <circle cx="320" cy="320" r="120" fill="#0F1736" stroke="url(#g)" stroke-width="9"/>
  <g clip-path="url(#irisClip)">
    <rect x="246" y="258" width="26" height="150" rx="6" fill="url(#bars)"/>
    <rect x="280" y="312" width="26" height="96" rx="6" fill="url(#bars)"/>
    <rect x="314" y="346" width="26" height="62" rx="6" fill="url(#bars)"/>
    <rect x="348" y="368" width="26" height="40" rx="6" fill="url(#bars)"/>
    <rect x="382" y="382" width="26" height="26" rx="6" fill="url(#bars)"/>
  </g>
  <circle cx="505" cy="224" r="40" fill="#FF5C5C" fill-opacity="0.22"/>
  <circle cx="505" cy="224" r="22" fill="#FF5C5C"/>`;
