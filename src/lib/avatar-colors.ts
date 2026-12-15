// Neutral greys: MailOS is black and white. Letters stay dark for contrast in both themes.
const avatarColors = [
	{ background: "#E8EAED", foreground: "#202124" },
	{ background: "#DADCE0", foreground: "#202124" },
	{ background: "#CFD2D6", foreground: "#202124" },
	{ background: "#C4C7CB", foreground: "#202124" },
	{ background: "#B8BCC1", foreground: "#202124" },
	{ background: "#D3D3D3", foreground: "#202124" },
	{ background: "#E0E0E0", foreground: "#202124" },
	{ background: "#C9C9C9", foreground: "#202124" },
	{ background: "#BDBDBD", foreground: "#202124" },
	{ background: "#D6D8DA", foreground: "#202124" },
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
