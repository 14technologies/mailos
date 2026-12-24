import type { ReactNode } from "react";

export default function SettingsLayout({ children }: { children: ReactNode }) {
	return (
		<div className="min-h-full px-6 pb-28 pt-4 md:px-10 md:pb-16 md:pt-8">
			<div className="mx-auto w-full max-w-3xl">{children}</div>
		</div>
	);
}
