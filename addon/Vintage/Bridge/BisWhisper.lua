--------------------------------------------------------------------------------
-- Vintage Bridge: "bis-rolls" whispers
-- A raider whispers whoever runs the loot "bis-rolls" (or "!bis", "BIS slots?") and
-- listeners hear "bis-asked" with their open and used slots, to whisper back. Only
-- people in the group are answered, by the raid's leader, assistants, or whoever
-- awards the loot, and only with BIS enforcement on.
--------------------------------------------------------------------------------

local _, ns = ...

local Core = ns.Core
local Result = Core.Result
local Secrets = ns.Secrets

local ANSWER_AGAIN_SECONDS = 5

local BisWhisper = { answeredAt = {} }
ns.BisWhisper = BisWhisper

--- The group member a whisper is from, as the roster names them. A whisper may add the realm.
---@param sender string
---@return string|nil
local function groupMember(sender)
	local key = Core.BisSlots.NameKey(sender)
	local members = ns.Context:BuildGroupSnapshot()
	for _, member in ipairs(members) do
		if Core.BisSlots.NameKey(member.name) == key then
			return member.name
		end
	end
	for _, member in ipairs(members) do
		local name = Core.BisSlots.NameKey(member.name)
		if name:find(" ", 1, true) and key:sub(1, #name + 1) == name .. " " then
			return member.name
		end
	end
	-- A roster that shows first names only: the whisper has the full name.
	local first = key:match("^(%S+) ")
	for _, member in ipairs(members) do
		if first and Core.BisSlots.NameKey(member.name) == first then
			return sender
		end
	end
	return nil
end

function BisWhisper:OnWhisper(text, sender)
	if not ns.db.profile.bisEnforce then
		return
	end
	text, sender = Secrets.Public(text), Secrets.Public(sender)
	if type(sender) ~= "string" or not Core.BisSlots.IsQuestion(text) then
		return
	end
	if not (ns.Context:LeadsOrAssists() or ns.Context:IsMasterLooter() or ns.Gargul:StartedByMe()) then
		return
	end
	local name = groupMember(sender)
	local last = self.answeredAt[sender]
	if not name or (last and GetTime() - last < ANSWER_AGAIN_SECONDS) then
		return
	end
	self.answeredAt[sender] = GetTime()
	local status = ns.Executor:Execute("bis-status", { name = name })
	if status.success then
		status.data.target = sender
		ns.Executor:Notify("bis-asked", Result.success(status.data))
	end
end

--- Starts listening. Called once at login.
function BisWhisper:Initialize()
	ns.Events:On("CHAT_MSG_WHISPER", "BisWhisper", function(_, text, sender)
		self:OnWhisper(text, sender)
	end)
end

return BisWhisper
