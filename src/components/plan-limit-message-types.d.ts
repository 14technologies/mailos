export type PlanLimitMessageProps = {
	message: string;
	/** The server refused because of the plan (code PLAN_LIMIT). */
	planLimit: boolean;
	className?: string;
};
