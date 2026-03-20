/**
 * Real Estate Rental Income Distribution Simulator (Pure JS Version)
 * Ported from Python/Flask implementation.
 */

// --- Configuration & Constants ---
const PROPERTY_NAME = "Kuala Lumpur Residency - Block A, Unit 3B";
const TICKER = "KLRA3B";
const TOTAL_SUPPLY = 1000;
const SLOTS_PER_DAY = 86400;
const MINIMUM_HOLDING_DAYS = 30;
const MIN_UTXO_LOVELACE = 2000000;
const USDCX_DECIMALS = 6;
const USDCX_UNITS_PER_TOKEN = 10 ** USDCX_DECIMALS;
const MONTHLY_RENTAL_USDCX = 3000;
const MONTHLY_RENTAL_USDCX_UNITS = MONTHLY_RENTAL_USDCX * USDCX_UNITS_PER_TOKEN;
const INITIAL_USDCX = {
    "Property Manager": 0,
    "Agent": 0,
    "Alice": 5000,
    "Bob": 5000,
    "Charlie": 5000,
    "Diana": 5000
};
const INVESTOR_NAMES = ["Alice", "Bob", "Charlie", "Diana"];

// --- Core Classes ---

class Wallet {
    constructor(name, initialUsdcx = 0) {
        this.name = name;
        this.usdcxUnits = initialUsdcx * USDCX_UNITS_PER_TOKEN;
        this.tokens = {}; // policyId -> amount
        this.lovelace = 10000 * 1000000; // 10k ADA
    }

    get usdcxBalance() {
        return this.usdcxUnits / USDCX_UNITS_PER_TOKEN;
    }
}

class StakeDatum {
    constructor(holderPkh, stakedAtSlot, tokenAmount) {
        this.holderPkh = holderPkh;
        this.stakedAtSlot = stakedAtSlot;
        this.tokenAmount = tokenAmount;
    }
}

class StakedUTxO {
    constructor(txHash, datum, wallet) {
        this.txHash = txHash;
        this.datum = datum;
        this.wallet = wallet;
        this.lovelace = MIN_UTXO_LOVELACE;
    }
}

class BlockchainSimulator {
    constructor(genesisSlot = 100000000) {
        this.currentSlot = genesisSlot;
        this.wallets = {};
        this.stakedUtxos = [];
        this.policyId = null;
        this.lastDistDay = 0;
        this.monthCounter = 0;
        this.agentPaid = false;
        this._txCounter = 0;
        this.eventLog = [];
    }

    log(msg) {
        this.eventLog.push(msg);
        if (this.onLogUpdate) this.onLogUpdate(msg);
    }

    addWallet(wallet) {
        this.wallets[wallet.name] = wallet;
    }

    nextTxHash() {
        this._txCounter++;
        return Math.random().toString(16).substring(2, 10) + Math.random().toString(16).substring(2, 10);
    }

    advanceDays(days) {
        this.currentSlot += days * SLOTS_PER_DAY;
        const currentDay = Math.round((this.currentSlot - 100000000) / SLOTS_PER_DAY);
        this.log(`Advanced ${days} days. Now at Day ${currentDay}.`);

        let distributions = [];
        while (currentDay >= this.lastDistDay + 30) {
            this.lastDistDay += 30;
            const res = this._processDistribution();
            distributions.push(res);
        }
        return distributions;
    }

    _processDistribution() {
        this.monthCounter++;
        const rentUnits = MONTHLY_RENTAL_USDCX_UNITS;
        const rentDisplay = MONTHLY_RENTAL_USDCX;

        if (!this.agentPaid) {
            this.agentPaid = true;
            const agentWallet = this.wallets["Agent"];
            agentWallet.usdcxUnits += rentUnits;
            const res = {
                month: this.monthCounter,
                agentCommission: true,
                rent: rentDisplay,
                payouts: [{ name: "Agent", calculation: `100% of ${rentDisplay.toLocaleString()}`, payout: rentDisplay }],
                message: "First month rent goes to the agent."
            };
            this.log(`Month ${this.monthCounter}: Agent commission ${rentDisplay.toLocaleString()} USDCx.`);
            return res;
        }

        const eligible = [];
        const ineligible = [];
        for (const utxo of this.stakedUtxos) {
            const heldSlots = this.currentSlot - utxo.datum.stakedAtSlot;
            if (heldSlots >= MINIMUM_HOLDING_DAYS * SLOTS_PER_DAY) {
                eligible.push(utxo);
            } else {
                ineligible.push(utxo);
            }
        }

        if (eligible.length === 0) {
            const res = {
                month: this.monthCounter,
                agentCommission: false,
                rent: rentDisplay,
                payouts: [],
                message: `No one has held for ${MINIMUM_HOLDING_DAYS}+ days. Nothing distributed.`
            };
            this.log(`Month ${this.monthCounter}: No eligible holders.`);
            return res;
        }

        const totalEligibleTokens = eligible.reduce((sum, u) => sum + u.datum.tokenAmount, 0);
        const payouts = [];
        let totalPaidUnits = 0;

        // Sort by amount for remainder assignment
        const sortedEligible = [...eligible].sort((a, b) => b.datum.tokenAmount - a.datum.tokenAmount);

        for (const utxo of sortedEligible) {
            const share = utxo.datum.tokenAmount / TOTAL_SUPPLY;
            const payoutUnits = Math.floor(share * rentUnits);
            const payoutUsdcx = payoutUnits / USDCX_UNITS_PER_TOKEN;
            
            payouts.push({
                name: utxo.wallet.name,
                tokens: utxo.datum.tokenAmount,
                calculation: `${utxo.datum.tokenAmount} / ${TOTAL_SUPPLY} x ${rentDisplay.toLocaleString()} = ${payoutUsdcx.toLocaleString(undefined, {minimumFractionDigits:2})}`,
                payout: payoutUsdcx,
                payoutUnits: payoutUnits
            });
            totalPaidUnits += payoutUnits;
        }

        // Remainder to largest holder
        const expectedTotalUnits = Math.floor((totalEligibleTokens / TOTAL_SUPPLY) * rentUnits);
        const remainder = expectedTotalUnits - totalPaidUnits;
        if (remainder > 0 && payouts.length > 0) {
            payouts[0].payoutUnits += remainder;
            payouts[0].payout = payouts[0].payoutUnits / USDCX_UNITS_PER_TOKEN;
            totalPaidUnits += remainder;
        }

        // Apply payouts
        for (const p of payouts) {
            this.wallets[p.name].usdcxUnits += p.payoutUnits;
        }

        const skippedNames = ineligible.map(u => u.wallet.name).join(", ");
        const paidNames = payouts.map(p => p.name).join(", ");
        this.log(`Month ${this.monthCounter}: Distributed ${totalPaidUnits / USDCX_UNITS_PER_TOKEN} USDCx to ${paidNames}.` + 
                 (skippedNames ? ` Skipped: ${skippedNames}.` : ""));

        return {
            month: this.monthCounter,
            agentCommission: false,
            rent: rentDisplay,
            totalEligible: totalEligibleTokens,
            payouts: payouts,
            skipped: ineligible.map(u => u.wallet.name),
            totalDistributed: totalPaidUnits / USDCX_UNITS_PER_TOKEN,
            message: `Month ${this.monthCounter}: ${(totalPaidUnits / USDCX_UNITS_PER_TOKEN).toLocaleString()} USDCx distributed.`
        };
    }
}

// --- UI Logic ---

let sim = null;

function init() {
    sim = new BlockchainSimulator();
    for (const name of ["Property Manager", "Agent", ...INVESTOR_NAMES]) {
        sim.addWallet(new Wallet(name, INITIAL_USDCX[name]));
    }
    sim.log("Simulation initialized. All wallets created.");
    render();
}

function render(lastDist = null) {
    document.getElementById("current-day").textContent = Math.round((sim.currentSlot - 100000000) / SLOTS_PER_DAY);
    document.getElementById("current-month").textContent = sim.monthCounter;

    document.getElementById("btn-mint").disabled = sim.policyId !== null;
    document.getElementById("btn-sell").disabled = sim.policyId === null || 
        (sim.wallets["Property Manager"].tokens[sim.policyId] || 0) === 0;

    const tbody = document.getElementById("balance-body");
    tbody.innerHTML = "";
    for (const name of ["Property Manager", "Agent", ...INVESTOR_NAMES]) {
        const w = sim.wallets[name];
        const tok = w.tokens[sim.policyId] || 0;
        const locked = sim.stakedUtxos.filter(u => u.wallet.name === name).reduce((sum, u) => sum + u.datum.tokenAmount, 0);
        let held = 0;
        const utxo = sim.stakedUtxos.find(u => u.wallet.name === name);
        if (utxo) held = (sim.currentSlot - utxo.datum.stakedAtSlot) / SLOTS_PER_DAY;

        const tr = document.createElement("tr");
        if (name === "Agent") tr.className = "row-agent";
        tr.innerHTML = `
            <td><strong>${w.name}</strong></td>
            <td class="num">${w.usdcxBalance.toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2})}</td>
            <td class="num">${tok.toLocaleString()}</td>
            <td class="num">${locked.toLocaleString()}</td>
            <td class="num">${locked > 0 ? held.toFixed(1) + " d" : "-"}</td>
        `;
        tbody.appendChild(tr);
    }

    const totalLocked = sim.stakedUtxos.reduce((sum, u) => sum + u.datum.tokenAmount, 0);
    const lr = document.createElement("tr");
    lr.className = "row-locked";
    lr.innerHTML = `<td>Locked (contract)</td><td class="num">--</td><td class="num">${totalLocked.toLocaleString()}</td><td class="num">--</td><td class="num">--</td>`;
    tbody.appendChild(lr);

    const logBox = document.getElementById("event-log");
    logBox.innerHTML = sim.eventLog.map(l => `<div class="log-entry">${l}</div>`).join("");
    logBox.scrollTop = logBox.scrollHeight;

    if (lastDist) {
        renderDistribution(lastDist);
    }
}

function renderDistribution(d) {
    const box = document.getElementById("distribution-result");
    box.style.display = "block";
    document.getElementById("dist-title").textContent = `Month ${d.month} Distribution`;
    document.getElementById("dist-message").textContent = d.message;

    if (d.agentCommission) {
        document.getElementById("dist-formula").textContent = "";
        document.getElementById("dist-body").innerHTML = `<tr><td>Agent</td><td>100% of ${d.rent.toLocaleString()} USDCx</td><td class="num">${d.rent.toLocaleString(undefined, {minimumFractionDigits:2})}</td></tr>`;
        return;
    }

    if (d.payouts && d.payouts.length > 0) {
        document.getElementById("dist-formula").textContent = "Formula: (your eligible KLRA3B / total KLRA3B) x rent = your payout";
        let rows = "";
        for (const p of d.payouts) {
            rows += `<tr><td>${p.name}</td><td>${p.calculation}</td><td class="num">${p.payout.toLocaleString(undefined, {minimumFractionDigits:2})}</td></tr>`;
        }
        rows += `<tr class="row-total"><td>TOTAL</td><td></td><td class="num">${d.totalDistributed.toLocaleString(undefined, {minimumFractionDigits:2})}</td></tr>`;
        document.getElementById("dist-body").innerHTML = rows;
    } else {
        document.getElementById("dist-formula").textContent = "";
        document.getElementById("dist-body").innerHTML = `<tr><td colspan="3" style="text-align:center;color:#525878">${d.message}</td></tr>`;
    }
}

// --- Action Handlers ---

function doMint() {
    if (sim.policyId) return;
    sim.policyId = "mock_policy_" + Math.random().toString(16).substring(2, 8);
    sim.wallets["Property Manager"].tokens[sim.policyId] = TOTAL_SUPPLY;
    sim.log(`Minted 1,000 ${TICKER}. All assigned to Property Manager.`);
    render();
}

function doSell() {
    const mgr = sim.wallets["Property Manager"];
    const names = INVESTOR_NAMES;
    const allocs = {};
    let total = 0;
    for (const n of names) {
        const val = parseInt(document.getElementById("alloc-" + n).value) || 0;
        allocs[n] = val;
        total += val;
    }

    if (total !== TOTAL_SUPPLY) {
        alert(`Allocation must total ${TOTAL_SUPPLY}. Got ${total}.`);
        return;
    }

    for (const name in allocs) {
        const amount = allocs[name];
        if (amount > 0) {
            const investor = sim.wallets[name];
            const cost = amount * USDCX_UNITS_PER_TOKEN;
            mgr.tokens[sim.policyId] -= amount;
            investor.tokens[sim.policyId] = (investor.tokens[sim.policyId] || 0) + amount;
            investor.usdcxUnits -= cost;
            mgr.usdcxUnits += cost;
        }
    }
    sim.log(`Sold ${TICKER} to investors. Payment received in USDCx.`);
    render();
}

function doLock() {
    const name = document.getElementById("lock-name").value;
    const amount = parseInt(document.getElementById("lock-amount").value);
    if (!amount || amount <= 0) { alert("Enter an amount to lock."); return; }
    
    const wallet = sim.wallets[name];
    if ((wallet.tokens[sim.policyId] || 0) < amount) {
        alert("Insufficient tokens.");
        return;
    }

    wallet.tokens[sim.policyId] -= amount;
    const datum = new StakeDatum(name, sim.currentSlot, amount);
    sim.stakedUtxos.push(new StakedUTxO(sim.nextTxHash(), datum, wallet));
    sim.log(`${name} locked ${amount} ${TICKER}.`);
    render();
}

function doUnlock() {
    const name = document.getElementById("unlock-name").value;
    const utxos = sim.stakedUtxos.filter(u => u.wallet.name === name);
    if (utxos.length === 0) { alert("Nothing to unlock."); return; }

    const wallet = sim.wallets[name];
    let total = 0;
    for (const u of utxos) {
        total += u.datum.tokenAmount;
        wallet.tokens[sim.policyId] = (wallet.tokens[sim.policyId] || 0) + u.datum.tokenAmount;
        sim.stakedUtxos = sim.stakedUtxos.filter(x => x !== u);
    }
    sim.log(`${name} unlocked ${total} ${TICKER}.`);
    render();
}

function doAdvance() {
    const days = parseInt(document.getElementById("advance-days").value);
    if (!days || days < 1) { alert("Enter days to advance."); return; }
    const dists = sim.advanceDays(days);
    render(dists.length > 0 ? dists[dists.length - 1] : null);
}

function doReset() {
    if (confirm("Reset simulation?")) {
        init();
        document.getElementById("distribution-result").style.display = "none";
    }
}

// --- Live Allocation Update ---
function updateAllocSum() {
    let total = 0;
    for (const n of INVESTOR_NAMES) {
        total += parseInt(document.getElementById("alloc-" + n).value) || 0;
    }
    const el = document.getElementById("alloc-sum");
    el.textContent = total.toLocaleString();
    const wrap = el.closest(".alloc-total");
    if (total !== 1000) wrap.classList.add("over");
    else wrap.classList.remove("over");
}

window.onload = () => {
    init();
    for (const n of INVESTOR_NAMES) {
        document.getElementById("alloc-" + n).addEventListener("input", updateAllocSum);
    }
};
