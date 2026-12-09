--------------------------------------------------------------------------------
-- Vintage Core: loot council awards
-- Who a loot council gave each item to, as the export carries it (raid-export's
-- awards, libs/bridge-format). FromRCLootCouncil reads RCLootCouncil's loot
-- history (docs/features/active/loot-council, Part A): the entries from this
-- raid's window (its first record to its last, with some grace), for winners who
-- were in the raid, each checked against the drops the game recorded. Pure: the
-- Bridge passes in RCLootCouncil's history table.
--------------------------------------------------------------------------------

local _, ns = ...

local Core = ns.Core

local Awards = {}
Core.Awards = Awards

--- The export's cap (AWARDS_MAX in libs/bridge-format).
Awards.MAX = 1000
--- The most history entries read per export, so a years-long history can't stall the client.
Awards.SCAN_MAX = 20000
--- Seconds before the raid's first record that still count: RCLootCouncil stamps the server's
--- clock, Vintage the client's, and the two can differ by a few minutes.
Awards.CLOCK_GRACE = 600
--- Seconds after the raid's last record (snapshot, boss, or drop) that still count: loot handed
--- out after the last kill, and the clocks' difference. An export the next day, out of the group,
--- must not pick up another run's awards.
Awards.END_GRACE = 1800
--- The largest item id taken: the export refuses integers past what JavaScript holds exactly.
Awards.MAX_ITEM_ID = 2147483647

-- The export's text limits.
local LIMITS = { response = 64, responseId = 32, note = 200, boss = 100, ref = 64 }

local function wholeNumber(value, min, max)
	if type(value) ~= "number" or value ~= math.floor(value) or value < min or (max and value > max) then
		return nil
	end
	return value
end

--- Whether a string is valid UTF-8, as the export requires of every string. RCLootCouncil's
--- history can be written by any client, so its text is checked before the export sees it: one
--- invalid string would otherwise make the whole export fail.
local function utf8(value)
	return (Core.BridgeFormat.Schema.Utf8(value))
end

--- A non-empty valid string cut to the export's limit, or nil.
local function text(value, max)
	if type(value) ~= "string" or value == "" then
		return nil
	end
	local cut = Core.Truncate(value, max)
	return cut ~= "" and utf8(cut) and cut or nil
end

--- A winner the export's unitName takes: valid UTF-8, at most 48 bytes, at least 2 UTF-16 units.
local function winnerName(value)
	if type(value) ~= "string" or #value > 48 then
		return nil
	end
	local valid, units = Core.BridgeFormat.Schema.Utf8(value)
	return valid and units >= 2 and value or nil
end

--- When the raid started: its first snapshot or boss pull, whichever came first.
---@param session table
---@return number|nil
function Awards.RaidStart(session)
	local start
	for _, snapshot in ipairs(session.attendance or {}) do
		if type(snapshot.at) == "number" and (not start or snapshot.at < start) then
			start = snapshot.at
		end
	end
	for _, encounter in ipairs(session.encounters or {}) do
		if type(encounter.startedAt) == "number" and (not start or encounter.startedAt < start) then
			start = encounter.startedAt
		end
	end
	return start
end

--- When the raid ended as far as Vintage saw: its last snapshot, boss attempt, or drop.
---@param session table
---@return number|nil
function Awards.RaidEnd(session)
	local last
	local function later(at)
		if type(at) == "number" and (not last or at > last) then
			last = at
		end
	end
	for _, snapshot in ipairs(session.attendance or {}) do
		later(snapshot.at)
	end
	for _, encounter in ipairs(session.encounters or {}) do
		later(encounter.endedAt)
	end
	for _, drop in ipairs(session.loot or {}) do
		later(drop.at)
	end
	return last
end

--- Whether a history winner was in the raid. RCLootCouncil keys Forever's winners by the full
--- "First Last" name; until it's known which form the group APIs give on Forever (addon-for-
--- members Q6), a winner also matches a one-word snapshot name equal to its first name, when
--- exactly one raider has that first name.
---@param names string[] everyone in the night's snapshots
---@return function inRaid(winner) → boolean
function Awards.RaiderLookup(names)
	local unique, seen = {}, {}
	for _, name in ipairs(names or {}) do
		if type(name) == "string" then
			local lower = string.lower(name)
			if not seen[lower] then
				seen[lower] = true
				unique[#unique + 1] = name
			end
		end
	end
	local exact = Core.Roster.GroupLookup(unique)
	-- "Bloodfen Il", "Bloodfen-Stonemaul", and "Bloodfen" all have the first name "bloodfen".
	local function firstName(name)
		return string.lower(string.match(name, "^([^%s%-]+)") or name)
	end
	local firstNames, oneWord = {}, {}
	for _, name in ipairs(unique) do
		local first = firstName(name)
		firstNames[first] = (firstNames[first] or 0) + 1
		if not string.find(name, "[%s%-]") then
			oneWord[first] = true
		end
	end
	return function(winner)
		if exact(winner) then
			return true
		end
		local first = firstName(winner)
		return string.find(winner, "%s") ~= nil and oneWord[first] == true and firstNames[first] == 1
	end
end

--- Item id → how many times the game recorded it dropping, for matching awards to drops.
local function dropCounts(loot)
	local counts = {}
	for _, drop in ipairs(loot or {}) do
		if type(drop.itemId) == "number" then
			counts[drop.itemId] = (counts[drop.itemId] or 0) + (drop.count or 1)
		end
	end
	return counts
end

--- One history entry as an award, or nil when it isn't one this raid can carry. The time comes
--- from the entry's id ("<server time>-<n>"); entries from before RCLootCouncil 2.7 have none
--- and are skipped.
local function fromEntry(winner, entry, first, last, unknownBoss)
	if type(entry) ~= "table" then
		return nil
	end
	local ref = type(entry.id) == "string" and #entry.id <= LIMITS.ref and utf8(entry.id) and entry.id or nil
	local at = ref and tonumber(string.match(ref, "^(%d+)%-"))
	if not (at and at >= first and at <= last) then
		return nil
	end
	local link = type(entry.lootWon) == "string" and entry.lootWon or nil
	local itemId = link and wholeNumber(tonumber(string.match(link, "item:(%d+)")), 1, Awards.MAX_ITEM_ID)
	if not itemId then
		return nil
	end
	local responseId = entry.responseID
	if type(responseId) == "number" then
		responseId = wholeNumber(responseId, 0, Awards.MAX_ITEM_ID) and string.format("%d", responseId) or nil
	end
	local boss = text(entry.boss, LIMITS.boss)
	return {
		itemId = itemId,
		winner = winner,
		at = at,
		source = "rclc",
		ref = ref,
		response = text(entry.response, LIMITS.response),
		responseId = text(responseId, LIMITS.responseId),
		awardReason = entry.isAwardReason == true or nil,
		votes = wholeNumber(entry.votes, 0, 100),
		note = text(entry.note, LIMITS.note),
		boss = boss ~= unknownBoss and boss or nil,
	}
end

--- The awards RCLootCouncil recorded during this raid, oldest first. An award is verified when
--- the game also recorded its item dropping in the raid, one drop per award; the rest are kept
--- but unverified, since a traded item never shows as a drop to its winner, and any client can
--- write RCLootCouncil's history.
---@param context table { session, history, unknownBoss }
---   history: RCLootCouncil:GetHistoryDB(), { [winner] = { entry, ... } }
---   unknownBoss: the game's UNKNOWN, which RCLootCouncil writes when it has no boss
---@return table[] awards, in the export's shape
function Awards.FromRCLootCouncil(context)
	local session, history = context.session, context.history
	if type(session) ~= "table" or type(history) ~= "table" then
		return {}
	end
	local start = Awards.RaidStart(session)
	if not start then
		return {}
	end
	local first = start - Awards.CLOCK_GRACE
	local last = (Awards.RaidEnd(session) or start) + Awards.END_GRACE
	local raiders = {}
	for _, snapshot in ipairs(session.attendance or {}) do
		for _, member in ipairs(snapshot.members or {}) do
			raiders[#raiders + 1] = member.name
		end
	end
	local inRaid = Awards.RaiderLookup(raiders)

	local found, seen, scanned = {}, {}, 0
	for winner, entries in pairs(history) do
		if scanned >= Awards.SCAN_MAX then
			break
		end
		local name = winnerName(winner)
		if name and type(entries) == "table" and inRaid(name) then
			for _, entry in ipairs(entries) do
				scanned = scanned + 1
				if scanned > Awards.SCAN_MAX then
					break
				end
				local award = fromEntry(name, entry, first, last, context.unknownBoss)
				-- The same award can arrive twice (the master looter's own copy and the group's).
				local key = award and (string.lower(name) .. "|" .. award.ref)
				if award and not seen[key] then
					seen[key] = true
					found[#found + 1] = award
				end
			end
		end
	end

	table.sort(found, function(a, b)
		if a.at ~= b.at then
			return a.at < b.at
		end
		return a.ref < b.ref
	end)
	local drops = dropCounts(session.loot)
	local awards = {}
	for index = 1, math.min(#found, Awards.MAX) do
		local award = found[index]
		local left = drops[award.itemId] or 0
		award.verified = left > 0
		drops[award.itemId] = left - 1
		awards[index] = award
	end
	return awards
end

return Awards
