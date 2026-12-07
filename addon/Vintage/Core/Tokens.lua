--------------------------------------------------------------------------------
-- Vintage Core: Forever's tier tokens
-- The item a boss drops in place of a set piece, and the slot that piece fills,
-- so the loot council can show a token's slot and compare it with what a raider
-- wears there. The twin of libs/loot-table's tokens.ts; a TS test keeps the two
-- the same.
--
-- Source: the "-- Forever" block of RCLootCouncil 3.26.1's Utils/tokenData.lua
-- (evil-morfar/RCLootCouncil2, LGPL-3.0). Its other entries are other game
-- versions' tokens and are left out. Item 279027 sits in the run but isn't in
-- that table; it is left out rather than guessed.
--------------------------------------------------------------------------------

local _, ns = ...

local Core = ns.Core

local Tokens = {}
Core.Tokens = Tokens

--- itemId → the set piece's slot, in libs/loot-table's slot names.
Tokens.SLOTS = {
	[279024] = "chest", -- Corrupted Chestguard of the Warden
	[279025] = "chest", -- Corrupted Chestguard of the Sentinel
	[279026] = "chest", -- Corrupted Chestguard of the Harbinger
	[279028] = "shoulder", -- Corrupted Pauldrons of the Warden
	[279029] = "shoulder", -- Corrupted Pauldrons of the Sentinel
	[279030] = "shoulder", -- Corrupted Pauldrons of the Harbinger
	[279031] = "head", -- Corrupted Helm of the Warden
	[279032] = "head", -- Corrupted Helm of the Sentinel
	[279033] = "head", -- Corrupted Helm of the Harbinger
	[279034] = "hands", -- Corrupted Gloves of the Warden
	[279035] = "hands", -- Corrupted Gloves of the Sentinel
	[279036] = "hands", -- Corrupted Gloves of the Harbinger
	[279037] = "legs", -- Corrupted Leggings of the Warden
	[279038] = "legs", -- Corrupted Leggings of the Sentinel
	[279039] = "legs", -- Corrupted Leggings of the Harbinger
	[279040] = "feet", -- Corrupted Boots of the Warden
	[279041] = "feet", -- Corrupted Boots of the Sentinel
	[279042] = "feet", -- Corrupted Boots of the Harbinger
}

--- The slot a token's set piece fills, or nil for anything that isn't a known Forever token.
---@param itemId any
---@return string|nil
function Tokens.Slot(itemId)
	if type(itemId) ~= "number" then
		return nil
	end
	return Tokens.SLOTS[itemId]
end
