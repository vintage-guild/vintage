--------------------------------------------------------------------------------
-- Vintage Bridge: RCLootCouncil's loot history
-- The guild runs loot council in RCLootCouncil until Vintage's own council is
-- verified, and runs outside the guild may use it for good
-- (docs/features/active/loot-council). This reads its history for the export;
-- Core.Awards picks this raid's awards out of it. Nothing happens without
-- RCLootCouncil, and nothing here writes to it.
--------------------------------------------------------------------------------

local _, ns = ...

local RCLootCouncil = {}
ns.RCLootCouncil = RCLootCouncil

--- RCLootCouncil's loot history for this realm (`RCLootCouncil:GetHistoryDB()`,
--- `{ [winner] = { entry, ... } }`), or nil when the addon isn't loaded. Its API is
--- undocumented, so the call is guarded and the result only checked for being a table; Core
--- checks every field.
---@return table|nil
function RCLootCouncil:History()
	local addon = rawget(_G, "RCLootCouncil")
	if type(addon) ~= "table" or type(addon.GetHistoryDB) ~= "function" then
		return nil
	end
	local ok, history = pcall(addon.GetHistoryDB, addon)
	if ok and type(history) == "table" then
		return history
	end
	return nil
end

return RCLootCouncil
