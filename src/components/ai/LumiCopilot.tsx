"use client";

import React, { useState, useEffect, useRef } from 'react';
import {
  Sparkles,
  X,
  Send,
  ShieldAlert,
  Fuel,
  BarChart3,
  Bot,
  Loader2,
  CheckCircle2,
  RefreshCw,
} from 'lucide-react';

interface AuditCardData {
  routeName: string;
  driverName: string;
  vehicleModel: string;
  efficiencyScore: number;
  riskLevel: 'BAIXO' | 'MEDIO' | 'ALTO' | 'CRITICO';
  estimatedFuelSavedLiters: number;
  costReductionPercentage: number;
  keyInsights: string[];
  executiveSummary: string;
  provider: string;
}

interface MessageItem {
  id: string;
  role: 'user' | 'assistant';
  content?: string;
  provider?: string;
  audit?: AuditCardData;
}

interface AIStatusState {
  online: boolean;
  provider: 'lumi-4b' | 'openai' | 'offline';
  model: string;
}

const PROVIDER_LABELS: Record<string, string> = {
  'lumi-4b': 'Lumi 4B • Local',
  openai: 'OpenAI Fallback',
  fallback: 'Análise Local',
};

const RISK_STYLES: Record<string, string> = {
  BAIXO: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
  MEDIO: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  ALTO: 'bg-orange-500/15 text-orange-300 border-orange-500/30',
  CRITICO: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
};

export function LumiCopilot() {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<AIStatusState>({
    online: false,
    provider: 'offline',
    model: 'lumi-4b',
  });
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState<MessageItem[]>([
    {
      id: 'welcome',
      role: 'assistant',
      content:
        'Olá! Sou o **Lumi 4B**, seu copiloto de logística do RouteGuardian. Posso analisar suas rotas, apontar alertas de geofence, sugerir economia de combustível ou auditar a última rota com base nos seus dados reais.',
      provider: 'lumi-4b',
    },
  ]);

  const scrollRef = useRef<HTMLDivElement | null>(null);

  const checkStatus = async () => {
    try {
      const res = await fetch('/api/ai/status');
      const data = await res.json();
      if (data.success) {
        setStatus({
          online: Boolean(data.online),
          provider: data.provider || 'offline',
          model: data.model || 'lumi-4b',
        });
      }
    } catch {
      setStatus({ online: false, provider: 'offline', model: 'lumi-4b' });
    }
  };

  useEffect(() => {
    checkStatus();
  }, []);

  useEffect(() => {
    if (open && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, open, loading]);

  const sendMessage = async (text?: string) => {
    const prompt = (text ?? input).trim();
    if (!prompt || loading) return;

    const userMsg: MessageItem = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: prompt,
    };

    const history = messages
      .filter((m) => m.content && m.id !== 'welcome')
      .slice(-6)
      .map((m) => ({ role: m.role, content: m.content! }));

    setMessages((prev) => [...prev, userMsg]);
    if (!text) setInput('');
    setLoading(true);

    try {
      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: prompt, history }),
      });
      const data = await res.json();

      if (data.success && data.reply) {
        setMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: 'assistant',
            content: data.reply,
            provider: data.provider,
          },
        ]);
      } else {
        setMessages((prev) => [
          ...prev,
          {
            id: `e-${Date.now()}`,
            role: 'assistant',
            content: data.message || 'Não foi possível obter resposta do Lumi 4B agora.',
          },
        ]);
      }
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          content: 'Erro de conexão ao consultar o Lumi 4B.',
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const runLatestAudit = async () => {
    if (loading) return;
    setMessages((prev) => [
      ...prev,
      { id: `u-${Date.now()}`, role: 'user', content: 'Auditar última rota com Lumi 4B' },
    ]);
    setLoading(true);

    try {
      const res = await fetch('/api/ai/audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json();

      if (data.success && data.audit && data.route) {
        setMessages((prev) => [
          ...prev,
          {
            id: `audit-${Date.now()}`,
            role: 'assistant',
            provider: data.audit.provider,
            audit: {
              routeName: data.route.name,
              driverName: data.route.driverName,
              vehicleModel: data.route.vehicleModel,
              ...data.audit,
            },
          },
        ]);
      } else {
        setMessages((prev) => [
          ...prev,
          {
            id: `e-${Date.now()}`,
            role: 'assistant',
            content: data.message || 'Nenhuma rota encontrada para auditar.',
          },
        ]);
      }
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          content: 'Erro ao executar auditoria com Lumi 4B.',
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const dotColor =
    status.provider === 'lumi-4b'
      ? 'bg-emerald-400'
      : status.provider === 'openai'
      ? 'bg-amber-400'
      : 'bg-rose-400';

  const statusText =
    status.provider === 'lumi-4b'
      ? 'Lumi 4B Online'
      : status.provider === 'openai'
      ? 'OpenAI Fallback'
      : 'IA Offline';

  return (
    <>
      {/* Floating launcher button */}
      {!open && (
        <button
          onClick={() => {
            setOpen(true);
            checkStatus();
          }}
          className="fixed bottom-6 right-6 z-50 flex items-center gap-2.5 bg-indigo-600 hover:bg-indigo-500 text-white px-4 py-3 rounded-2xl shadow-2xl shadow-indigo-600/30 border border-indigo-400/30 transition-all duration-200 hover:scale-[1.03] cursor-pointer"
          aria-label="Abrir Copiloto Lumi 4B"
        >
          <Sparkles className="w-5 h-5" />
          <span className="text-sm font-bold">Lumi 4B</span>
          <span className={`w-2.5 h-2.5 rounded-full ${dotColor} ring-2 ring-indigo-600`} />
        </button>
      )}

      {/* Chat panel */}
      {open && (
        <div className="fixed bottom-6 right-6 z-50 w-[380px] max-w-[calc(100vw-2rem)] h-[560px] max-h-[calc(100vh-3rem)] bg-slate-950/95 backdrop-blur-xl border border-slate-800 rounded-2xl shadow-2xl flex flex-col overflow-hidden">
          {/* Header */}
          <div className="flex items-center justify-between px-4 py-3.5 bg-gradient-to-r from-indigo-600/20 to-violet-600/15 border-b border-slate-800">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-indigo-600/25 border border-indigo-500/30 flex items-center justify-center">
                <Bot className="w-5 h-5 text-indigo-300" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-white leading-tight">Lumi 4B Copiloto</h3>
                <div className="flex items-center gap-1.5 mt-0.5">
                  <span className={`w-2 h-2 rounded-full ${dotColor}`} />
                  <span className="text-[11px] text-slate-400">{statusText}</span>
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1">
              <button
                onClick={checkStatus}
                title="Atualizar status"
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => setOpen(false)}
                title="Fechar"
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Quick Actions */}
          <div className="px-3 py-2 border-b border-slate-800/80 flex gap-1.5 overflow-x-auto no-scrollbar">
            <button
              onClick={runLatestAudit}
              disabled={loading}
              className="inline-flex items-center gap-1 text-[11px] font-semibold whitespace-nowrap bg-indigo-600/15 hover:bg-indigo-600/25 text-indigo-300 border border-indigo-500/30 px-2.5 py-1.5 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
            >
              <BarChart3 className="w-3 h-3" />
              Auditar última rota
            </button>
            <button
              onClick={() => sendMessage('Resuma a situação atual das minhas rotas e entregas.')}
              disabled={loading}
              className="inline-flex items-center gap-1 text-[11px] font-semibold whitespace-nowrap bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800 px-2.5 py-1.5 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
            >
              <Sparkles className="w-3 h-3 text-indigo-400" />
              Resumir rotas
            </button>
            <button
              onClick={() => sendMessage('Há alertas de geofence ou falhas nas entregas? O que devo investigar?')}
              disabled={loading}
              className="inline-flex items-center gap-1 text-[11px] font-semibold whitespace-nowrap bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800 px-2.5 py-1.5 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
            >
              <ShieldAlert className="w-3 h-3 text-amber-400" />
              Geofence
            </button>
            <button
              onClick={() => sendMessage('Com base nos veículos cadastrados, como posso reduzir o consumo de combustível?')}
              disabled={loading}
              className="inline-flex items-center gap-1 text-[11px] font-semibold whitespace-nowrap bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800 px-2.5 py-1.5 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
            >
              <Fuel className="w-3 h-3 text-emerald-400" />
              Combustível
            </button>
          </div>

          {/* Messages */}
          <div ref={scrollRef} className="flex-1 overflow-y-auto p-3.5 space-y-3">
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                {msg.audit ? (
                  <div className="w-full bg-slate-900 border border-indigo-500/30 rounded-2xl p-3.5 space-y-2.5 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-bold text-white text-sm">{msg.audit.routeName}</p>
                        <p className="text-[11px] text-slate-400">
                          {msg.audit.driverName} · {msg.audit.vehicleModel}
                        </p>
                      </div>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                          RISK_STYLES[msg.audit.riskLevel] || RISK_STYLES.BAIXO
                        }`}
                      >
                        Risco {msg.audit.riskLevel}
                      </span>
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                      <div className="bg-slate-950/70 rounded-xl p-2 text-center border border-slate-800">
                        <p className="text-[10px] text-slate-500">Eficiência</p>
                        <p className="text-base font-extrabold text-indigo-300">
                          {msg.audit.efficiencyScore}/100
                        </p>
                      </div>
                      <div className="bg-slate-950/70 rounded-xl p-2 text-center border border-slate-800">
                        <p className="text-[10px] text-slate-500">Economia</p>
                        <p className="text-base font-extrabold text-emerald-400">
                          {msg.audit.estimatedFuelSavedLiters}L
                        </p>
                      </div>
                      <div className="bg-slate-950/70 rounded-xl p-2 text-center border border-slate-800">
                        <p className="text-[10px] text-slate-500">Redução</p>
                        <p className="text-base font-extrabold text-emerald-300">
                          {msg.audit.costReductionPercentage}%
                        </p>
                      </div>
                    </div>

                    <p className="text-slate-300 leading-relaxed">{msg.audit.executiveSummary}</p>

                    <ul className="space-y-1">
                      {msg.audit.keyInsights.map((ins, i) => (
                        <li key={i} className="flex items-start gap-1.5 text-slate-300">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 flex-shrink-0 mt-0.5" />
                          <span>{ins}</span>
                        </li>
                      ))}
                    </ul>

                    {msg.provider && (
                      <p className="text-[10px] text-slate-500 text-right pt-1">
                        {PROVIDER_LABELS[msg.provider] || msg.provider}
                      </p>
                    )}
                  </div>
                ) : (
                  <div
                    className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                      msg.role === 'user'
                        ? 'bg-indigo-600 text-white rounded-br-sm'
                        : 'bg-slate-900 border border-slate-800 text-slate-200 rounded-bl-sm'
                    }`}
                  >
                    {msg.content}
                    {msg.role === 'assistant' && msg.provider && (
                      <p className="text-[10px] text-slate-500 mt-1.5">
                        {PROVIDER_LABELS[msg.provider] || msg.provider}
                      </p>
                    )}
                  </div>
                )}
              </div>
            ))}

            {loading && (
              <div className="flex justify-start">
                <div className="bg-slate-900 border border-slate-800 text-slate-400 rounded-2xl rounded-bl-sm px-3.5 py-2.5 text-xs flex items-center gap-2">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-400" />
                  Lumi 4B analisando seus dados...
                </div>
              </div>
            )}
          </div>

          {/* Input */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendMessage();
            }}
            className="p-3 border-t border-slate-800 bg-slate-950 flex items-center gap-2"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Pergunte algo sobre sua operação..."
              className="flex-1 bg-slate-900 border border-slate-800 focus:border-indigo-500 rounded-xl px-3.5 py-2.5 text-xs text-slate-100 placeholder:text-slate-500 outline-none transition-colors"
            />
            <button
              type="submit"
              disabled={loading || !input.trim()}
              className="bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white p-2.5 rounded-xl transition-colors cursor-pointer"
              aria-label="Enviar mensagem"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </div>
      )}
    </>
  );
}
