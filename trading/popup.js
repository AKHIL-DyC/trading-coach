const GROQ_API = 'https://api.groq.com/openai/v1/chat/completions';

const SYSTEM_PROMPT = `You are an experienced trading coach. Your role:
- Help traders log and review their trades
- Ask insightful questions about trade rationale
- Provide constructive feedback on trade decisions
- Keep responses concise and actionable
- Help users learn from both winning and losing trades

When a user mentions taking a trade, guide them through the logging process.
When they report a trade result, help them analyze what happened.
Be encouraging but honest. Focus on process over outcomes.`;

let conversation = [
  { role: 'system', content: SYSTEM_PROMPT }
];
let apiKey = null;
let currentTradeId = null;
let currentTradeData = null;
let awaitingTradeSelection = null;

function scrollToBottom() {
  const container = document.getElementById('chatContainer');
  container.scrollTop = container.scrollHeight;
}

function showLoading() {
  document.getElementById('loadingIndicator').classList.remove('hidden');
  scrollToBottom();
}

function hideLoading() {
  document.getElementById('loadingIndicator').classList.add('hidden');
}

function addMessage(role, text, extra = {}) {
  const msgs = document.getElementById('messages');
  const div = document.createElement('div');
  div.className = `message ${role}`;
  if (extra.type === 'screenshot') {
    div.innerHTML = `<div class="msg-text">${escapeHtml(text)}</div>
      <img src="${extra.screenshot}" class="chat-screenshot" onclick="window.open(this.src)">`;
  } else if (extra.type === 'image') {
    div.innerHTML = `<img src="${extra.url}" class="chat-screenshot">`;
  } else {
    div.innerHTML = `<div class="msg-text">${escapeHtml(text)}</div>`;
  }
  div.style.animationDelay = '0s';
  msgs.appendChild(div);
  scrollToBottom();
}

function addSystemMessage(text) {
  const msgs = document.getElementById('messages');
  const div = document.createElement('div');
  div.className = 'message system';
  div.innerHTML = `<div class="msg-text">${escapeHtml(text)}</div>`;
  msgs.appendChild(div);
  scrollToBottom();
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

function formatTimestamp(ts) {
  return new Date(ts).toLocaleString();
}

async function captureScreenshot() {
  try {
    const result = await chrome.runtime.sendMessage({ action: 'captureScreenshot' });
    if (!result.success) throw new Error(result.error || 'Unknown error');
    return result.dataUrl;
  } catch (err) {
    console.error('Screenshot error:', err);
    throw new Error(`Could not capture screenshot: ${err.message}`);
  }
}

async function analyzeScreenshot(screenshotData) {
  if (!apiKey) throw new Error('Please set your Groq API key in Settings first.');

  const response = await fetch(GROQ_API, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      model: 'meta-llama/llama-4-scout-17b-16e-instruct',
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: `Analyze this trading screenshot. Extract any trading information you can find.
Return your findings in this exact JSON format (no markdown, no backticks, just raw JSON):
{
  "pair": "the trading pair or instrument",
  "entryPrice": "entry price as number or null",
  "slPrice": "stop loss price as number or null",
  "tpPrice": "take profit price as number or null",
  "slAmount": "stop loss in dollars/currency as number or null",
  "tpAmount": "take profit in dollars/currency as number or null",
  "otherInfo": "any other relevant info seen"
}

If you cannot see a trading platform/chart clearly, set "pair" to null and explain what you see in "otherInfo".`
            },
            {
              type: 'image_url',
              image_url: { url: screenshotData }
            }
          ]
        }
      ],
      max_tokens: 1024
    })
  });

  if (!response.ok) {
    const err = await response.text();
    throw new Error(`Groq API error: ${err}`);
  }

  const data = await response.json();
  let text = data.choices[0].message.content.trim();

  if (text.startsWith('```')) {
    text = text.replace(/```(json)?\n?/g, '').trim();
  }

  try {
    return JSON.parse(text);
  } catch {
    return { otherInfo: text, pair: null };
  }
}

async function chatWithGroq(messages, useRulebook = false) {
  if (!apiKey) throw new Error('Please set your Groq API key in Settings first.');

  const msgs = messages.map(m => ({ role: m.role, content: m.content }));

  if (useRulebook) {
    const rulebook = await TradingDB.getRulebook();
    if (rulebook && rulebook.content) {
      msgs.unshift({
        role: 'system',
        content: `You have access to the trader's rulebook. Use these rules to inform your answers:\n\n${rulebook.content}`
      });
    }
  }

  const response = await fetch(GROQ_API, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      model: 'meta-llama/llama-4-scout-17b-16e-instruct',
      messages: msgs,
      temperature: 0.7,
      max_tokens: 2048
    })
  });

  if (!response.ok) {
    const err = await response.text();
    throw new Error(`Groq API error: ${err}`);
  }

  const data = await response.json();
  return data.choices[0].message.content;
}

async function handleTradeCapture() {
  addSystemMessage('📸 Capturing screenshot...');
  showLoading();

  try {
    const screenshot = await captureScreenshot();
    hideLoading();

    addMessage('assistant', 'Got the screenshot! Let me analyze it...', { type: 'screenshot', screenshot });
    showLoading();

    const analysis = await analyzeScreenshot(screenshot);
    hideLoading();

    let msg = '';
    if (analysis.pair || analysis.entryPrice) {
      msg += 'I found this on your chart:\n';
      if (analysis.pair) msg += `• Pair: ${analysis.pair}\n`;
      if (analysis.entryPrice) msg += `• Entry: ${analysis.entryPrice}\n`;
      if (analysis.slPrice) msg += `• SL: ${analysis.slPrice}\n`;
      if (analysis.tpPrice) msg += `• TP: ${analysis.tpPrice}\n`;
      if (analysis.slAmount) msg += `• SL Amount: $${analysis.slAmount}\n`;
      if (analysis.tpAmount) msg += `• TP Amount: $${analysis.tpAmount}\n`;
      if (analysis.otherInfo) msg += `\nOther: ${analysis.otherInfo}\n`;
    } else {
      msg = "I couldn't find clear trade details in the screenshot.\n";
      if (analysis.otherInfo) msg += `${analysis.otherInfo}\n`;
    }

    msg += '\nPlease confirm or update the details below:';

    currentTradeData = {
      screenshot,
      pair: analysis.pair || '',
      entryPrice: analysis.entryPrice || '',
      slPrice: analysis.slPrice || '',
      tpPrice: analysis.tpPrice || '',
      slAmount: analysis.slAmount || '',
      tpAmount: analysis.tpAmount || ''
    };

    addMessage('assistant', msg);
    showTradeForm('pair', 'Trading Pair (e.g., EURUSD)', currentTradeData.pair);
  } catch (err) {
    hideLoading();
    addMessage('assistant', `❌ Error: ${err.message}`);
  }
}

function showTradeForm(field, label, value) {
  const form = document.getElementById('tradeForm');
  const labelEl = document.getElementById('formLabel');
  const input = document.getElementById('formInput');
  const submit = document.getElementById('formSubmit');

  form.classList.remove('hidden');
  labelEl.textContent = label;
  input.value = value || '';
  input.focus();
  input.select();

  const fields = ['pair', 'entryPrice', 'slPrice', 'tpPrice', 'slAmount', 'tpAmount', 'reason'];
  const labels = {
    pair: 'Trading Pair (e.g., EURUSD)',
    entryPrice: 'Entry Price',
    slPrice: 'Stop Loss Price',
    tpPrice: 'Take Profit Price',
    slAmount: 'Stop Loss Amount ($)',
    tpAmount: 'Take Profit Amount ($)',
    reason: 'What is your reason for taking this trade?'
  };

  function handleSubmit() {
    const val = input.value.trim();
    if (!val && field !== 'slAmount' && field !== 'tpAmount') {
      input.style.borderColor = '#ff4444';
      return;
    }
    input.style.borderColor = '';
    currentTradeData[field] = val;
    form.classList.add('hidden');

    const idx = fields.indexOf(field);
    if (idx < fields.length - 1) {
      const nextField = fields[idx + 1];
      let skip = false;
      if ((nextField === 'slAmount' || nextField === 'tpAmount') && currentTradeData.slPrice && currentTradeData.tpPrice) {
        skip = true;
      }
      if (!skip) {
        showTradeForm(nextField, labels[nextField], currentTradeData[nextField] || '');
      } else {
        showTradeForm('reason', labels.reason, currentTradeData.reason || '');
      }
    } else {
      finalizeTrade();
    }
  }

  submit.onclick = handleSubmit;
  input.onkeydown = (e) => {
    if (e.key === 'Enter') handleSubmit();
  };
}

async function finalizeTrade() {
  addSystemMessage('Saving trade...');
  showLoading();

  try {
    const trade = {
      screenshot: currentTradeData.screenshot,
      pair: currentTradeData.pair,
      entryPrice: currentTradeData.entryPrice,
      slPrice: currentTradeData.slPrice,
      tpPrice: currentTradeData.tpPrice,
      slAmount: currentTradeData.slAmount || null,
      tpAmount: currentTradeData.tpAmount || null,
      reason: currentTradeData.reason,
      result: 'pending',
      pnl: null,
      pnlPercent: null,
      exitNotes: null,
      exitTime: null,
      timestamp: Date.now()
    };

    const saved = await TradingDB.addTrade(trade);
    currentTradeId = saved.id;

    conversation.push({
      role: 'user',
      content: `I took a trade: ${trade.pair} at ${trade.entryPrice}, SL: ${trade.slPrice}, TP: ${trade.tpPrice}. Reason: ${trade.reason}`
    });

    hideLoading();

    addMessage('assistant', `✅ Trade saved! ${trade.pair} at ${trade.entryPrice} | SL: ${trade.slPrice} | TP: ${trade.tpPrice}

Reason noted: ${trade.reason}

I'll check in with you later on how this trade goes. Remember to stick to your plan! 💪`);

    currentTradeData = null;
  } catch (err) {
    hideLoading();
    addMessage('assistant', `❌ Error saving trade: ${err.message}`);
  }
}

async function handleResult(resultType) {
  if (!currentTradeId) {
    const trades = await TradingDB.getAllTrades();
    const pending = trades.filter(t => t.result === 'pending');
    if (pending.length === 0) {
      addMessage('assistant', "I don't see any open trades. Did you take a new trade?");
      return;
    }

    if (pending.length === 1) {
      currentTradeId = pending[0].id;
    } else if (pending.length > 1) {
      awaitingTradeSelection = pending;
      let msg = 'Which trade closed? Reply with the number:\n\n';
      pending.forEach((t, i) => {
        const resultIcon = t.result === 'pending' ? '⏳' : '';
        msg += `${i + 1}. ${resultIcon} ${t.pair || 'Unknown'} @ ${t.entryPrice || '?'} (${formatTimestamp(t.timestamp)})\n`;
      });
      addMessage('assistant', msg);
      return;
    }
  }

  const trade = await TradingDB.getTrade(currentTradeId);
  if (!trade) {
    addMessage('assistant', 'Trade not found.');
    currentTradeId = null;
    return;
  }

  if (resultType === 'sl') {
    trade.result = 'hit_sl';
    const slVal = trade.slAmount || 'unknown';
    addMessage('assistant', `Sorry about the SL hit on ${trade.pair}. Let's analyze this.

Was there anything you could have done differently? What's the loss amount? (enter $ amount or "skip")`);
    await askForPnl(trade, 'sl');
  } else if (resultType === 'tp') {
    trade.result = 'hit_tp';
    const tpVal = trade.tpAmount || 'unknown';
    addMessage('assistant', `🎯 TP hit on ${trade.pair}! Great job sticking to the plan.

What's the profit amount? (enter $ amount or "skip")`);
    await askForPnl(trade, 'tp');
  } else if (resultType === 'close') {
    trade.result = 'manual_close';
    addMessage('assistant', `You manually closed ${trade.pair}. What was the P&L? (enter $ amount or "skip")`);
    await askForPnl(trade, 'close');
  }
}

async function askForPnl(trade, type) {
  const form = document.getElementById('tradeForm');
  const labelEl = document.getElementById('formLabel');
  const input = document.getElementById('formInput');
  const submit = document.getElementById('formSubmit');

  form.classList.remove('hidden');
  labelEl.textContent = 'P&L Amount ($) - positive for profit, negative for loss:';
  input.value = '';
  input.focus();

  function handleSubmit() {
    const val = input.value.trim();
    form.classList.add('hidden');

    if (val.toLowerCase() === 'skip' || val === '') {
      finalizeResult(trade, null);
      return;
    }

    const num = parseFloat(val);
    if (isNaN(num)) {
      finalizeResult(trade, null);
      return;
    }

    finalizeResult(trade, num);
  }

  submit.onclick = handleSubmit;
  input.onkeydown = (e) => {
    if (e.key === 'Enter') handleSubmit();
  };
}

async function finalizeResult(trade, pnl) {
  showLoading();

  const updates = {
    result: trade.result,
    pnl: pnl,
    exitTime: Date.now(),
    exitPrice: null
  };

  if (trade.result === 'hit_sl' && trade.slPrice) {
    updates.exitPrice = trade.slPrice;
  } else if (trade.result === 'hit_tp' && trade.tpPrice) {
    updates.exitPrice = trade.tpPrice;
  }

  if (pnl !== null && trade.entryPrice) {
    try {
      const entry = parseFloat(trade.entryPrice);
      if (!isNaN(entry) && entry !== 0) {
        updates.pnlPercent = (pnl / entry) * 100;
      }
    } catch {}
  }

  try {
    await TradingDB.updateTrade(trade.id, updates);

    conversation.push({
      role: 'user',
      content: `Trade ${trade.pair} ${trade.result}: P&L = ${pnl !== null ? '$' + pnl : 'not specified'}`
    });

    hideLoading();

    let coachMsg = '';
    if (trade.result === 'hit_tp') {
      coachMsg = `✅ Trade result recorded: TP hit!`;
      if (pnl !== null) coachMsg += ` Profit: $${pnl}`;
      coachMsg += `\n\nGood work following your plan! What did you learn from this trade?`;
    } else if (trade.result === 'hit_sl') {
      coachMsg = `📉 Trade result recorded: SL hit.`;
      if (pnl !== null) coachMsg += ` Loss: $${pnl}`;
      coachMsg += `\n\nLosses are part of trading. Key questions:
1. Did you stick to your plan?
2. Was the SL based on technical levels or just random?
3. What would you do differently?`;
    } else {
      coachMsg = `Trade result recorded: Manual close.`;
      if (pnl !== null) coachMsg += ` P&L: $${pnl}`;
      coachMsg += `\n\nWhy did you close early? Let's review your decision.`;
    }

    addMessage('assistant', coachMsg);
    currentTradeId = null;
  } catch (err) {
    hideLoading();
    addMessage('assistant', `❌ Error updating trade: ${err.message}`);
  }
}

async function sendMessage(text) {
  if (!text.trim()) return;

  addMessage('user', text);
  document.getElementById('messageInput').value = '';
  document.getElementById('messageInput').style.height = 'auto';

  conversation.push({ role: 'user', content: text });

  const lowerText = text.toLowerCase();
  const trimmed = text.trim();

  if (awaitingTradeSelection) {
    const num = parseInt(trimmed);
    if (num > 0 && num <= awaitingTradeSelection.length) {
      currentTradeId = awaitingTradeSelection[num - 1].id;
      awaitingTradeSelection = null;
      await handleResult(document.getElementById('sendBtn').dataset.lastResult || 'sl');
      return;
    } else if (trimmed.toLowerCase() === 'cancel') {
      awaitingTradeSelection = null;
      addMessage('assistant', 'Trade selection cancelled.');
      return;
    } else {
      addMessage('assistant', `Please enter a number between 1 and ${awaitingTradeSelection.length}, or type "cancel".`);
      return;
    }
  }

  if (lowerText.includes('took a trade') || lowerText.includes('new trade') || lowerText.includes('entered') || lowerText.includes('opened a')) {
    await handleTradeCapture();
    return;
  }

  if (lowerText.includes('hit sl') || lowerText.includes('stopped out') || lowerText.includes('stop loss')) {
    await handleResult('sl');
    return;
  }

  if (lowerText.includes('hit tp') || lowerText.includes('take profit') || lowerText.includes('target hit')) {
    await handleResult('tp');
    return;
  }

  if (lowerText.includes('closed') || lowerText.includes('exited') || lowerText.includes('manual close')) {
    await handleResult('close');
    return;
  }

  if (lowerText.includes('rulebook') || lowerText.includes('rules') || lowerText.includes('what does the rule')) {
    await askRulebook(text);
    return;
  }

  showLoading();
  try {
    let useRulebook = false;
    const rulebook = await TradingDB.getRulebook();
    if (rulebook && rulebook.content) {
      const hasRuleContext = lowerText.includes('rule') || lowerText.includes('allowed') || lowerText.includes('permitted') || lowerText.includes('compliance');
      if (hasRuleContext) useRulebook = true;
    }

    const reply = await chatWithGroq(conversation, useRulebook);
    conversation.push({ role: 'assistant', content: reply });
    hideLoading();
    addMessage('assistant', reply);
  } catch (err) {
    hideLoading();
    addMessage('assistant', `❌ Error: ${err.message}`);
  }
}

async function askRulebook(question) {
  const rulebook = await TradingDB.getRulebook();
  if (!rulebook || !rulebook.content) {
    addMessage('assistant', "You haven't added any rules to your rulebook yet. Click the 📖 button to paste your trading rules.");
    return;
  }

  showLoading();
  try {
    const msgs = [
      {
        role: 'system',
        content: `You are a compliance assistant. Answer questions based on the trader's rulebook below. Be precise and quote relevant rules.\n\nRULEBOOK:\n${rulebook.content}`
      },
      { role: 'user', content: question }
    ];
    const reply = await chatWithGroq(msgs, false);
    hideLoading();

    conversation.push({ role: 'assistant', content: `[Rulebook] ${reply}` });
    addMessage('assistant', `📖 **Rulebook Answer:**\n\n${reply}`);
  } catch (err) {
    hideLoading();
    addMessage('assistant', `❌ Error: ${err.message}`);
  }
}

async function init() {
  apiKey = await TradingDB.getSetting('groqApiKey');

  if (!apiKey) {
    document.getElementById('settingsModal').classList.remove('hidden');
  }

  addMessage('assistant', `👋 Hey trader! I'm your AI trading coach.

Here's how I can help:
• **📸 Took a trade** - Say "I took a trade" or click the button. I'll screenshot your screen and log the trade.
• **🔴 Hit SL / 🟢 Hit TP** - Tell me when a trade closes, and I'll track the result.
• **📖 Rulebook** - Paste your firm's rules, then ask me questions about them.
• **📊 Dashboard** - View all your trade history with stats.

How can I help you today?`);

  document.getElementById('sendBtn').onclick = () => {
    const input = document.getElementById('messageInput');
    sendMessage(input.value);
  };

  document.getElementById('messageInput').onkeydown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      document.getElementById('sendBtn').click();
    }
  };

  document.getElementById('messageInput').oninput = function() {
    this.style.height = 'auto';
    this.style.height = Math.min(this.scrollHeight, 120) + 'px';
  };

  document.querySelectorAll('.action-btn').forEach(btn => {
    btn.onclick = () => {
      const action = btn.dataset.action;
      switch (action) {
        case 'trade': handleTradeCapture(); break;
        case 'sl': document.getElementById('sendBtn').dataset.lastResult = 'sl'; handleResult('sl'); break;
        case 'tp': document.getElementById('sendBtn').dataset.lastResult = 'tp'; handleResult('tp'); break;
        case 'close': document.getElementById('sendBtn').dataset.lastResult = 'close'; handleResult('close'); break;
        case 'rulebook': document.getElementById('rulebookModal').classList.remove('hidden'); break;
      }
    };
  });

  document.getElementById('settingsBtn').onclick = () => {
    document.getElementById('apiKeyInput').value = apiKey || '';
    document.getElementById('settingsModal').classList.remove('hidden');
  };

  document.getElementById('saveSettings').onclick = async () => {
    const key = document.getElementById('apiKeyInput').value.trim();
    if (key) {
      await TradingDB.setSetting('groqApiKey', key);
      apiKey = key;
      document.getElementById('settingsModal').classList.add('hidden');
      addSystemMessage('Settings saved.');
    }
  };

  document.getElementById('closeSettings').onclick = () => {
    document.getElementById('settingsModal').classList.add('hidden');
  };

  document.getElementById('rulebookBtn').onclick = async () => {
    const rulebook = await TradingDB.getRulebook();
    document.getElementById('rulebookInput').value = rulebook ? rulebook.content : '';
    document.getElementById('rulebookModal').classList.remove('hidden');
  };

  document.getElementById('saveRulebook').onclick = async () => {
    const content = document.getElementById('rulebookInput').value.trim();
    if (content) {
      await TradingDB.saveRulebook(content);
      document.getElementById('rulebookModal').classList.add('hidden');
      addSystemMessage('✅ Rulebook saved! You can now ask questions about your rules.');
    }
  };

  document.getElementById('closeRulebook').onclick = () => {
    document.getElementById('rulebookModal').classList.add('hidden');
  };

  document.getElementById('dashboardBtn').onclick = () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('dashboard.html') });
  };

  document.getElementById('formInput').onkeydown = (e) => {
    if (e.key === 'Escape') {
      document.getElementById('tradeForm').classList.add('hidden');
    }
  };
}

document.addEventListener('DOMContentLoaded', init);
