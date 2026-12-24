export type DomainRuleAction = "store" | "forward" | "reject";
export type DomainRuleField = "recipient" | "sender" | "title";
/** Rules saved before body matching was removed still carry "content"; they never match. */
export type StoredDomainRuleField = DomainRuleField | "content";
export type DomainRuleOperator = "contains" | "exact" | "starts_with" | "ends_with" | "regex";

export type DomainRule = {
	id: string;
	domainId: string;
	name: string | null;
	enabled: boolean;
	matchField: StoredDomainRuleField;
	matchOperator: DomainRuleOperator;
	matchValue: string;
	action: DomainRuleAction;
	mailboxId: string | null;
	forwardTo: string | null;
	keepCopy: boolean;
	rejectReason: string | null;
	priority: number;
	matchCount: number;
	lastMatchedAt: string | number | null;
};

export type DomainRuleMailbox = {
	id: string;
	localPart: string;
	displayName: string | null;
	disabled: boolean;
};

export type DomainRuleInput = {
	domainId: string;
	name?: string;
	enabled: boolean;
	matchField: StoredDomainRuleField;
	matchOperator: DomainRuleOperator;
	matchValue: string;
	action: DomainRuleAction;
	mailboxId?: string | null;
	forwardTo?: string | null;
	keepCopy: boolean;
	rejectReason?: string | null;
	priority: number;
};

export type DomainRoutingProps = {
	domain?: {
		id: string;
		hostname: string;
	};
};
