// Trusted lists for the Safe X-Ray.
//
// 1. Built-in: a small list of automation contracts that Safes commonly delegatecall into, each checked by hand
//    against the project's OWN published address list, and against Etherscan's verified source. Only the exact
//    function listed is accepted. Anything else sent to the same address is treated like any unknown delegatecall.
//    A delegatecall into one of these is never "routine": its code still runs as the Safe. It goes from
//    DO NOT SIGN (unknown code) to CHECK CAREFULLY (known code, check what it was told to do).
//
// 2. The team's own list: addresses the team adds once, at setup (their own wallets, payees, contracts they use).
//    It lives on the device that runs the check. A hacked device can change it, so it never turns a delegatecall
//    into an unknown contract, or a threshold change, into anything less than DO NOT SIGN.

export interface KnownAutomation {
  name: string;
  app: string; // where the user sees what it will do
  version: string;
  /** Selectors (first 4 bytes of call data) accepted for a delegatecall. */
  selectors: Record<string, string>;
  /** Where the address was checked. */
  sources: string[];
  checked: string;
}

export const KNOWN_AUTOMATION: Record<string, KnownAutomation> = {
  // DeFi Saver v3. Listed as "RecipeExecutor", version 1.0.7, in the project's mainnet address file; Etherscan
  // shows the contract as verified source, name RecipeExecutor. Six older versions are listed there as history;
  // they are NOT accepted here. When DeFi Saver moves to a new version, this entry must be updated by hand.
  "0x6e7dede13e011eee74e0c731a06c158377fc1cae": {
    name: "DeFi Saver RecipeExecutor",
    app: "DeFi Saver",
    version: "1.0.7",
    selectors: { "0x0c2c8750": "executeRecipe((string,bytes[],bytes32[],bytes4[],uint8[][]))" },
    sources: [
      "https://github.com/defisaver/defisaver-v3-contracts/blob/main/addresses/mainnet.json",
      "https://etherscan.io/address/0x6e7dede13e011eee74e0c731a06c158377fc1cae#code",
    ],
    checked: "2026-11-28",
  },
};

export interface TrustedEntry {
  address: string; // 0x… (lower case)
  name: string;
}

/** One entry per line: "0xaddress name". Anything after the address is the name. Bad lines are reported, not dropped silently. */
export function parseTrustedList(text: string): { entries: TrustedEntry[]; problems: string[] } {
  const entries: TrustedEntry[] = [];
  const problems: string[] = [];
  const seen = new Set<string>();
  text.split(/\r?\n/).forEach((line, i) => {
    const t = line.trim();
    if (!t || t.startsWith("#")) return;
    const m = /^(0x[0-9a-fA-F]{40})\b[\s,;:-]*(.*)$/.exec(t);
    if (!m) return void problems.push(`Line ${i + 1}: start with an address, 0x followed by 40 hex characters.`);
    const address = m[1].toLowerCase();
    if (seen.has(address)) return void problems.push(`Line ${i + 1}: ${address} is already on the list.`);
    seen.add(address);
    entries.push({ address, name: m[2].trim() || "(no name)" });
  });
  return { entries, problems };
}
