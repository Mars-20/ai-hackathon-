"use client";

import { useState, useEffect, useRef } from "react";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  MessageSquare,
  Send,
  CheckCircle2,
  Sparkles,
  ArrowRight,
  ArrowLeft,
  ShieldCheck,
  Loader2,
  User,
  AlertCircle,
} from "lucide-react";

interface SurveyQuestion {
  id: string;
  text: string;
  type?: string;
}

interface SurveyData {
  id: string;
  token: string;
  title: string;
  description?: string;
  questions: SurveyQuestion[];
  startup_name: string;
  startup_domain: string;
}

interface ChatMessage {
  id: string;
  sender: "bot" | "user";
  text: string;
  timestamp: Date;
}

export default function ConversationalSurveyPage() {
  const params = useParams();
  const token = params?.token as string;
  const locale = (params?.locale as string) || "ar";
  const isAr = locale === "ar";
  const tSurvey = useTranslations("survey");

  const [survey, setSurvey] = useState<SurveyData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Conversational state
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [currentQuestionIdx, setCurrentQuestionIdx] = useState(0);
  const [currentInput, setCurrentInput] = useState("");
  const [answers, setAnswers] = useState<Array<{ question_id: string; question_text: string; answer_text: string }>>([]);

  // Final contact step
  const [isContactStep, setIsContactStep] = useState(false);
  const [respondentName, setRespondentName] = useState("");
  const [respondentContact, setRespondentContact] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [isCompleted, setIsCompleted] = useState(false);

  // Time tracker
  const startTimeRef = useRef<number>(0);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    async function loadSurvey() {
      try {
        startTimeRef.current = Date.now();
        setLoading(true);
        const res = await fetch(`/api/surveys/${token}`);
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData.error || tSurvey("notFound"));
        }
        const data = await res.json();
        setSurvey(data.survey);

        // Initial welcome message
        const welcomeText = tSurvey("welcomePattern", {
          title: data.survey.title,
          count: data.survey.questions.length,
        });

        const firstQ = data.survey.questions[0]?.text || "";

        setMessages([
          { id: "msg_welcome", sender: "bot", text: welcomeText, timestamp: new Date() },
          { id: "msg_q0", sender: "bot", text: firstQ, timestamp: new Date() },
        ]);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message || String(err) : String(err));
      } finally {
        setLoading(false);
      }
    }

    if (token) {
      loadSurvey();
    }
  }, [token, tSurvey]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isContactStep, isCompleted]);

  useEffect(() => {
    if (!loading && !isCompleted && !isContactStep) {
      inputRef.current?.focus();
    }
  }, [loading, currentQuestionIdx, isContactStep, isCompleted]);

  const handleSendAnswer = () => {
    if (!currentInput.trim() || !survey) return;

    const currentQ = survey.questions[currentQuestionIdx];
    const userText = currentInput.trim();

    // 1. Add user message
    const userMsg: ChatMessage = {
      id: `user_${Date.now()}`,
      sender: "user",
      text: userText,
      timestamp: new Date(),
    };

    const newAnswers = [
      ...answers,
      {
        question_id: currentQ.id,
        question_text: currentQ.text,
        answer_text: userText,
      },
    ];
    setAnswers(newAnswers);
    setCurrentInput("");

    // 2. Advance to next question or contact step
    const nextIdx = currentQuestionIdx + 1;
    if (nextIdx < survey.questions.length) {
      setCurrentQuestionIdx(nextIdx);
      const nextQ = survey.questions[nextIdx];

      setMessages((prev) => [
        ...prev,
        userMsg,
        {
          id: `bot_q_${nextIdx}`,
          sender: "bot",
          text: nextQ.text,
          timestamp: new Date(),
        },
      ]);
    } else {
      // Reached end of questions
      setIsContactStep(true);
      const contactPrompt = tSurvey("contactPrompt");

      setMessages((prev) => [
        ...prev,
        userMsg,
        {
          id: "bot_contact",
          sender: "bot",
          text: contactPrompt,
          timestamp: new Date(),
        },
      ]);
    }
  };

  const handleFinalSubmit = async (skipContact = false) => {
    if (!survey || submitting) return;

    try {
      setSubmitting(true);
      const timeSpent = Math.round((Date.now() - startTimeRef.current) / 1000);

      const payload = {
        answers,
        respondent_name: skipContact ? null : respondentName.trim() || null,
        respondent_contact: skipContact ? null : respondentContact.trim() || null,
        time_spent_seconds: timeSpent,
        locale,
      };

      const res = await fetch(`/api/surveys/${token}/respond`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || tSurvey("notFound"));
      }

      setIsCompleted(true);
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message || String(err) : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#080b14] text-slate-100 flex flex-col items-center justify-center p-4">
        <Loader2 className="w-8 h-8 text-brand-400 animate-spin mb-4" />
        <p className="text-sm text-slate-400">{tSurvey("loading")}</p>
      </div>
    );
  }

  if (error || !survey) {
    return (
      <div className="min-h-screen bg-[#080b14] text-slate-100 flex flex-col items-center justify-center p-4">
        <div className="max-w-md w-full glass rounded-2xl p-6 border border-red-500/20 text-center">
          <AlertCircle className="w-10 h-10 text-red-400 mx-auto mb-3" />
          <h2 className="text-lg font-bold text-slate-100 mb-2">{tSurvey("notFound")}</h2>
          <p className="text-sm text-slate-400 mb-4">{error}</p>
        </div>
      </div>
    );
  }

  const progressPercent = Math.round(
    isCompleted ? 100 : ((currentQuestionIdx + (isContactStep ? 1 : 0)) / (survey.questions.length + 1)) * 100
  );

  return (
    <div className={`min-h-screen bg-[#080b14] text-slate-100 flex flex-col ${isAr ? "rtl" : "ltr"}`}>
      {/* Top Header */}
      <header className="glass border-b border-white/5 sticky top-0 z-20 backdrop-blur-md px-4 py-3">
        <div className="max-w-2xl mx-auto flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-brand-500/20 border border-brand-500/30 flex items-center justify-center text-brand-400">
              <MessageSquare className="w-4 h-4" />
            </div>
            <div>
              <h1 className="text-sm font-bold text-slate-100 leading-tight">{survey.title}</h1>
              <p className="text-xs text-slate-400">
                {survey.startup_name} • {survey.startup_domain}
              </p>
            </div>
          </div>
          <div className="text-xs font-semibold px-2.5 py-1 rounded-full bg-white/5 border border-white/10 text-slate-300">
            {progressPercent}%
          </div>
        </div>
        {/* Progress Bar */}
        <div className="w-full bg-white/5 h-1 mt-2.5 rounded-full overflow-hidden">
          <div
            className="bg-gradient-to-r from-brand-500 to-accent-500 h-full transition-all duration-300 ease-out"
            style={{ width: `${progressPercent}%` }}
          />
        </div>
      </header>

      {/* Main Chat Area */}
      <main className="flex-1 max-w-2xl w-full mx-auto p-4 flex flex-col justify-between">
        {/* Messages Stream */}
        <div className="space-y-4 mb-6">
          {messages.map((m) => {
            const isBot = m.sender === "bot";
            return (
              <div
                key={m.id}
                className={`flex gap-3 items-start animate-fade-in ${
                  isBot ? "justify-start" : "justify-end"
                }`}
              >
                {isBot && (
                  <div className="w-7 h-7 rounded-full bg-brand-500/20 border border-brand-500/30 flex items-center justify-center shrink-0 mt-0.5">
                    <Sparkles className="w-3.5 h-3.5 text-brand-400" />
                  </div>
                )}
                <div
                  className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                    isBot
                      ? "glass border border-white/10 text-slate-200 rounded-ss-none"
                      : "bg-brand-600 text-white rounded-se-none font-medium shadow-lg shadow-brand-500/10"
                  }`}
                >
                  {m.text}
                </div>
                {!isBot && (
                  <div className="w-7 h-7 rounded-full bg-white/10 border border-white/20 flex items-center justify-center shrink-0 mt-0.5 text-xs text-slate-300">
                    <User className="w-3.5 h-3.5" />
                  </div>
                )}
              </div>
            );
          })}

          {/* Contact Capture Card */}
          {isContactStep && !isCompleted && (
            <div className="glass rounded-2xl p-5 border border-brand-500/30 mt-4 animate-fade-in space-y-4 bg-brand-500/5">
              <div className="flex items-center gap-2 text-brand-400 text-xs font-semibold uppercase tracking-wider">
                <ShieldCheck className="w-4 h-4" />
                <span>{tSurvey("contactTitle")}</span>
              </div>
              <div className="space-y-3">
                <div>
                  <label className="text-xs text-slate-400 block mb-1">
                    {tSurvey("nameLabel")}
                  </label>
                  <input
                    type="text"
                    value={respondentName}
                    onChange={(e) => setRespondentName(e.target.value)}
                    placeholder={tSurvey("namePlaceholder")}
                    className="w-full text-sm bg-slate-900/80 border border-white/10 rounded-xl px-3.5 py-2.5 text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-brand-500 transition-colors"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-400 block mb-1">
                    {tSurvey("contactLabel")}
                  </label>
                  <input
                    type="text"
                    value={respondentContact}
                    onChange={(e) => setRespondentContact(e.target.value)}
                    placeholder={tSurvey("contactPlaceholder")}
                    className="w-full text-sm bg-slate-900/80 border border-white/10 rounded-xl px-3.5 py-2.5 text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-brand-500 transition-colors"
                  />
                </div>
              </div>
              <div className="flex items-center gap-2 pt-2">
                <button
                  onClick={() => handleFinalSubmit(false)}
                  disabled={submitting}
                  className="flex-1 btn-primary py-2.5 px-4 rounded-xl text-sm font-semibold flex items-center justify-center gap-2"
                >
                  {submitting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <>
                      <span>{tSurvey("submitConfirm")}</span>
                      {isAr ? <ArrowLeft className="w-4 h-4" /> : <ArrowRight className="w-4 h-4" />}
                    </>
                  )}
                </button>
                <button
                  onClick={() => handleFinalSubmit(true)}
                  disabled={submitting}
                  className="px-4 py-2.5 rounded-xl text-xs text-slate-400 hover:text-slate-200 glass transition-colors"
                >
                  {tSurvey("skip")}
                </button>
              </div>
            </div>
          )}

          {/* Success Screen */}
          {isCompleted && (
            <div className="glass rounded-2xl p-6 border border-green-500/30 text-center animate-fade-in bg-green-500/5 mt-4">
              <div className="w-12 h-12 rounded-full bg-green-500/20 border border-green-500/30 flex items-center justify-center text-green-400 mx-auto mb-3">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <h3 className="text-lg font-bold text-slate-100 mb-1">
                {tSurvey("thankYouTitle")}
              </h3>
              <p className="text-sm text-slate-300 max-w-sm mx-auto mb-4">
                {tSurvey("thankYouBody")}
              </p>
              <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/5 border border-white/10 text-xs text-slate-400">
                <ShieldCheck className="w-3.5 h-3.5 text-brand-400" />
                <span>{tSurvey("momTestBadge")}</span>
              </div>
            </div>
          )}

          <div ref={chatEndRef} />
        </div>

        {/* Floating Input Area (active during questions) */}
        {!isContactStep && !isCompleted && (
          <div className="sticky bottom-4 z-10 glass rounded-2xl p-2 border border-white/10 backdrop-blur-xl shadow-2xl">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSendAnswer();
              }}
              className="flex items-center gap-2"
            >
              <input
                ref={inputRef}
                type="text"
                value={currentInput}
                onChange={(e) => setCurrentInput(e.target.value)}
                placeholder={tSurvey("inputPlaceholder")}
                className="flex-1 bg-transparent px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={!currentInput.trim()}
                className="w-10 h-10 rounded-xl bg-brand-500 hover:bg-brand-400 disabled:opacity-40 disabled:hover:bg-brand-500 text-white flex items-center justify-center transition-all shrink-0 shadow-md shadow-brand-500/20"
                aria-label={tSurvey("sendAria")}
              >
                <Send className={`w-4 h-4 ${isAr ? "rotate-180" : ""}`} />
              </button>
            </form>
          </div>
        )}
      </main>

      {/* Footer */}
      <footer className="border-t border-white/5 py-3 text-center text-xs text-slate-500">
        <span>{tSurvey("poweredBy")} </span>
        <span className="font-semibold text-slate-400">Validation Copilot</span>
      </footer>
    </div>
  );
}
