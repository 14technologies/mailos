// People bring the colour: MailOS itself is black and white, so each person gets a steady muted tint.
// Dark letters on every one of them reach at least 7:1 in both themes.
const avatarColors = [
	{ background: "#C9D8EE", foreground: "#14233A" },
	{ background: "#C6E0D3", foreground: "#11301F" },
	{ background: "#EBD6B4", foreground: "#3A2606" },
	{ background: "#EBCBC6", foreground: "#43150F" },
	{ background: "#DACDEB", foreground: "#2C1747" },
	{ background: "#C3E0E4", foreground: "#0C2F35" },
	{ background: "#E8CBDC", foreground: "#431331" },
	{ background: "#DDDFB6", foreground: "#2C2E08" },
	{ background: "#D3D6DC", foreground: "#1D2127" },
	{ background: "#F0CFB4", foreground: "#432005" },
];

export function getAvatarColorStyle(identity: string): { backgroundColor: string; color: string } {
	let hash = 0;
	const stableIdentity = identity.trim().toLowerCase();

	for (let i = 0; i < stableIdentity.length; i++) {
		hash = (Math.imul(hash, 31) + stableIdentity.charCodeAt(i)) | 0;
	}

	const color = avatarColors[(hash >>> 0) % avatarColors.length];
	return { backgroundColor: color.background, color: color.foreground };
}
