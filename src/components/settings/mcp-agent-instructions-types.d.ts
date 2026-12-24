export type McpAgentInstructionsProps = {
	mode: "mail" | "admin";
	apiKey: string;
	/** What a mail key may do; decides what the instructions say. */
	scopes?: string[];
	mailboxes?: { id: string; address: string }[];
};
