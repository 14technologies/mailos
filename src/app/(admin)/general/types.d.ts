export interface GeneralSettings {
	outboundAttachmentMaxMb: number;
	/** Per-user Drive cap in GB; null uses the plan's limit. */
	driveStorageLimitGb: number | null;
	/** What the plan includes per person, in GB. */
	drivePlanLimitGb: number;
}
