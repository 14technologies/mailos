import type { ReactNode } from "react";

export type HeaderSearchProps = {
	value: string;
	onChange: (value: string) => void;
	label: string;
	placeholder?: string;
	onSubmit?: () => void;
	trailing?: ReactNode;
	inputProps?: Record<string, string>;
	// On phones, park the collapsed search icon at the right end of the header.
	mobileEnd?: boolean;
	// On phones, show the field inline at all times (no icon toggle); the header provides the pill.
	mobileBar?: boolean;
};
