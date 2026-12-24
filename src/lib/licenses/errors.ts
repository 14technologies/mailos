/** Something would go over what the license allows. The message says so in plain words. */
export class PlanLimitError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "PlanLimitError";
	}
}
