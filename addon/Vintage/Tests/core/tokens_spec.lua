-- Core.Tokens: Forever's tier tokens and the slot each fills.
local Load = dofile("Tests/support/load.lua")

local Tokens

before_each(function()
	Tokens = Load.files({ "Core/init.lua", "Core/Tokens.lua" }).Core.Tokens
end)

describe("Core.Tokens", function()
	it("gives each Forever token's slot", function()
		assert.are.equal("chest", Tokens.Slot(279024))
		assert.are.equal("shoulder", Tokens.Slot(279030))
		assert.are.equal("feet", Tokens.Slot(279042))
	end)

	it("holds the 18 tokens of the Forever block, three per slot", function()
		local perSlot = {}
		local count = 0
		for _, slot in pairs(Tokens.SLOTS) do
			perSlot[slot] = (perSlot[slot] or 0) + 1
			count = count + 1
		end
		assert.are.equal(18, count)
		for _, slot in ipairs({ "head", "shoulder", "chest", "hands", "legs", "feet" }) do
			assert.are.equal(3, perSlot[slot])
		end
	end)

	it("leaves out 279027 and other games' tokens", function()
		assert.is_nil(Tokens.Slot(279027))
		assert.is_nil(Tokens.Slot(22349)) -- Naxxramas, Classic Era
	end)

	it("answers nil for anything that isn't an item id", function()
		assert.is_nil(Tokens.Slot(nil))
		assert.is_nil(Tokens.Slot("279024"))
	end)
end)
