"use client";

import React, { useEffect, useId, useRef, useState } from "react";
import { Volume2 } from "lucide-react";

interface LuckyCatMascotProps {
  variant?: "greeting" | "thinking" | "avatar";
  size?: number;
  greetingText?: string;
}

const DEFAULT_GREETING = "Hi, I'm Lucky! What are we learning today?";

function CalicoCatSvg({
  size,
  mode,
  talking,
  excited,
}: {
  size: number;
  mode: "greeting" | "thinking" | "avatar";
  talking: boolean;
  excited: boolean;
}) {
  const uid = useId().replace(/:/g, "");
  const isMini = mode === "avatar";

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 96 96"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={`lucky-cat-svg is-${mode}${talking ? " is-talking" : ""}${excited ? " is-excited" : ""}`}
      style={{ flexShrink: 0, display: "block", overflow: "visible" }}
    >
      <defs>
        <linearGradient id={`lucky-bg-${uid}`} x1="10" y1="8" x2="86" y2="88" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#D7F2E1" />
          <stop offset="55%" stopColor="#9CD9B6" />
          <stop offset="100%" stopColor="#69B88B" />
        </linearGradient>
        <radialGradient id={`lucky-glow-${uid}`} cx="50%" cy="48%" r="46%">
          <stop offset="0%" stopColor="#F5D782" stopOpacity="0.42" />
          <stop offset="100%" stopColor="#F5D782" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`lucky-fur-${uid}`} x1="24" y1="22" x2="72" y2="82" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFDF9" />
          <stop offset="100%" stopColor="#F2E9DB" />
        </linearGradient>
        <linearGradient id={`lucky-ginger-${uid}`} x1="18" y1="18" x2="48" y2="52" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#E6A165" />
          <stop offset="100%" stopColor="#CC7E42" />
        </linearGradient>
        <linearGradient id={`lucky-charcoal-${uid}`} x1="52" y1="18" x2="78" y2="54" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#655952" />
          <stop offset="100%" stopColor="#3F3530" />
        </linearGradient>
      </defs>

      {/* Soft botanical green medallion behind Lucky */}
      <circle cx="48" cy="48" r="44" fill={`url(#lucky-bg-${uid})`} stroke="#98C4AA" strokeOpacity="0.45" strokeWidth="2" />
      <circle cx="48" cy="46" r="34" fill={`url(#lucky-glow-${uid})`} />

      {/* Gently swishing calico tail (visible on greeting/thinking) */}
      {!isMini && (
        <g className="lucky-tail">
          <path
            d="M68 70C79 68 85 59 83 49C82 44 78 44 76 48C75 54 72 60 66 63"
            stroke="#4A3D36"
            strokeWidth="7.5"
            strokeLinecap="round"
          />
          <path
            d="M83 49C82 45 79 44 77 47"
            stroke="#E29A5E"
            strokeWidth="6.5"
            strokeLinecap="round"
          />
        </g>
      )}

      {/* Main animated head & body group */}
      <g className="lucky-body-bob">
        {/* Matte Olive-Sage Headphones */}
        <path
          d="M20 46C20 28.5 32 18.5 48 18.5C64 18.5 76 28.5 76 46"
          stroke="#8DA56C"
          strokeWidth="5.2"
          strokeLinecap="round"
        />
        <rect x="14.5" y="38.5" width="8.5" height="17" rx="4.2" fill="#778F57" stroke="#D7B97A" strokeWidth="1.4" />
        <rect x="73" y="38.5" width="8.5" height="17" rx="4.2" fill="#778F57" stroke="#D7B97A" strokeWidth="1.4" />

        {/* Pointed Calico Ears (with subtle wiggle) */}
        <g className="lucky-ear-left">
          <path d="M26 39L24.5 21.5L39.5 30.5Z" fill={`url(#lucky-ginger-${uid})`} stroke="#C4773C" strokeWidth="1.2" strokeLinejoin="round" />
          <path d="M27.8 35.5L27.2 25.8L35.8 31Z" fill="#F2BEB0" />
        </g>
        <g className="lucky-ear-right">
          <path d="M70 39L71.5 21.5L56.5 30.5Z" fill={`url(#lucky-charcoal-${uid})`} stroke="#3B312C" strokeWidth="1.2" strokeLinejoin="round" />
          <path d="M68.2 35.5L68.8 25.8L60.2 31Z" fill="#F2BEB0" />
        </g>

        {/* Plump Warm-White Cat Head & Torso */}
        <path
          d="M24 44C24 31.5 33.5 26 48 26C62.5 26 72 31.5 72 44V67C72 75 63.5 80 48 80C32.5 80 24 75 24 67V44Z"
          fill={`url(#lucky-fur-${uid})`}
        />

        {/* Classic Calico Patches (Ginger left forehead + Charcoal right crown + body spots) */}
        <path
          d="M25.2 39.5C27 30.5 34.5 26.5 44.5 26.2C42.5 34.8 35.5 41.2 25.2 41.5Z"
          fill={`url(#lucky-ginger-${uid})`}
        />
        <path
          d="M70.8 41C69.5 31 62 26.5 52.8 26.3C54.8 35.2 61.5 41.8 70.8 42.5Z"
          fill={`url(#lucky-charcoal-${uid})`}
        />
        <path
          d="M24.2 58C29.5 57.5 33 61.5 32 67.5C27.5 67.5 24.5 64.5 24.2 58Z"
          fill={`url(#lucky-charcoal-${uid})`}
          fillOpacity="0.88"
        />
        <path
          d="M71.8 57.5C66.5 57 63 61 64 67C68.5 67 71.5 64 71.8 57.5Z"
          fill={`url(#lucky-ginger-${uid})`}
          fillOpacity="0.9"
        />

        {/* Soft Rosy Cheeks */}
        <ellipse cx="32.5" cy="51.5" rx="4.2" ry="2.4" fill="#F2A7A0" fillOpacity="0.45" />
        <ellipse cx="63.5" cy="51.5" rx="4.2" ry="2.4" fill="#F2A7A0" fillOpacity="0.45" />

        {/* Expressive Blinking Amber-Hazel Eyes */}
        <g className="lucky-eyes">
          <circle cx="38" cy="45.5" r="5.3" fill="#4A2E14" />
          <circle cx="38" cy="45.5" r="3.4" fill="#8C531E" />
          <circle cx="38" cy="45.5" r="2.2" fill="#23140A" />
          <circle cx="39.8" cy="43.7" r="1.6" fill="#FFFFFF" />

          <circle cx="58" cy="45.5" r="5.3" fill="#4A2E14" />
          <circle cx="58" cy="45.5" r="3.4" fill="#8C531E" />
          <circle cx="58" cy="45.5" r="2.2" fill="#23140A" />
          <circle cx="59.8" cy="43.7" r="1.6" fill="#FFFFFF" />
        </g>

        {/* Whiskers */}
        <path d="M26 49.5L31.5 50.2M26.5 53L31.8 52.5" stroke="#B8A99A" strokeWidth="1.4" strokeLinecap="round" />
        <path d="M70 49.5L64.5 50.2M69.5 53L64.2 52.5" stroke="#B8A99A" strokeWidth="1.4" strokeLinecap="round" />

        {/* Tiny Pink Nose */}
        <path d="M45.6 50.2H50.4L48 53Z" fill="#E69294" />

        {/* Expressive Mouth (animated when greeting/talking) */}
        {talking ? (
          <ellipse className="lucky-mouth-talk" cx="48" cy="56.2" rx="3.4" ry="2.7" fill="#D9787E" stroke="#5A4235" strokeWidth="1.3" />
        ) : (
          <path
            d="M43.8 54.8C45.2 56.8 47 56.8 48 55.2C49 56.8 50.8 56.8 52.2 54.8"
            stroke="#5A4235"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {/* Waving Calico Paw (greeting mode) */}
        {mode === "greeting" && (
          <g className="lucky-paw-wave">
            <ellipse cx="75.5" cy="63" rx="6.2" ry="7.8" transform="rotate(-18 75.5 63)" fill="#FFFDF9" stroke="#E0D4C3" strokeWidth="1.2" />
            <circle cx="74" cy="60.5" r="1.3" fill="#F0A8A8" />
            <circle cx="76.8" cy="60.2" r="1.3" fill="#F0A8A8" />
            <circle cx="75.6" cy="63.4" r="2" fill="#F0A8A8" />
          </g>
        )}

        {/* Mini Golden Spark on Chest */}
        <path
          className="lucky-spark"
          d="M48 63.5L49.7 67.6L53.8 69.3L49.7 71L48 75.1L46.3 71L42.2 69.3L46.3 67.6L48 63.5Z"
          fill="#F4CF65"
        />
      </g>
    </svg>
  );
}

export default function LuckyCatMascot({
  variant = "greeting",
  size,
  greetingText = DEFAULT_GREETING,
}: LuckyCatMascotProps) {
  const [typedCount, setTypedCount] = useState(0);
  const [excited, setExcited] = useState(false);
  const [speakingGreeting, setSpeakingGreeting] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);

  useEffect(() => {
    if (variant !== "greeting") return;
    setTypedCount(0);
    let idx = 0;
    const timer = window.setInterval(() => {
      idx += 1;
      setTypedCount(idx);
      if (idx >= greetingText.length) {
        window.clearInterval(timer);
      }
    }, 28);
    return () => window.clearInterval(timer);
  }, [variant, greetingText]);

  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
      if (audioUrlRef.current) {
        URL.revokeObjectURL(audioUrlRef.current);
        audioUrlRef.current = null;
      }
    };
  }, []);

  if (variant === "avatar") {
    return <CalicoCatSvg size={size ?? 22} mode="avatar" talking={false} excited={false} />;
  }

  if (variant === "thinking") {
    return <CalicoCatSvg size={size ?? 26} mode="thinking" talking={false} excited={false} />;
  }

  const isTyping = typedCount < greetingText.length;
  const visibleGreeting = greetingText.slice(0, typedCount);

  function replayGreeting() {
    setExcited(true);
    setTypedCount(0);
    let idx = 0;
    const timer = window.setInterval(() => {
      idx += 1;
      setTypedCount(idx);
      if (idx >= greetingText.length) {
        window.clearInterval(timer);
      }
    }, 24);
    window.setTimeout(() => setExcited(false), 750);
  }

  async function speakGreetingAloud(e: React.MouseEvent) {
    e.stopPropagation();
    if (speakingGreeting) {
      audioRef.current?.pause();
      setSpeakingGreeting(false);
      return;
    }
    setSpeakingGreeting(true);
    setExcited(true);
    window.setTimeout(() => setExcited(false), 750);
    try {
      const savedVoice =
        (typeof window !== "undefined" && window.localStorage.getItem("llc.reader.voice")) ||
        "qwen:Ryan";
      const qwenVoice = savedVoice.startsWith("qwen:") ? savedVoice.slice(5) : "Ryan";
      const res = await fetch("/api/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: greetingText,
          voice: qwenVoice,
          speed: 1.0,
          priority: "now",
        }),
      });
      if (!res.ok) throw new Error("TTS unavailable");
      const blob = await res.blob();
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
      const url = URL.createObjectURL(blob);
      audioUrlRef.current = url;
      const audio = new Audio(url);
      audioRef.current = audio;
      audio.onended = () => setSpeakingGreeting(false);
      audio.onerror = () => setSpeakingGreeting(false);
      await audio.play();
    } catch {
      setSpeakingGreeting(false);
    }
  }

  return (
    <div className="lucky-greeting-stage">
      <button
        type="button"
        className="lucky-mascot-btn"
        onClick={replayGreeting}
        title="Click Lucky to say hi again!"
        aria-label="Lucky the calico cat mascot"
      >
        <CalicoCatSvg
          size={size ?? 78}
          mode="greeting"
          talking={isTyping || speakingGreeting}
          excited={excited}
        />
      </button>

      <div className="lucky-speech-bubble" role="status" aria-live="polite">
        <span className="lucky-speech-text">
          {visibleGreeting}
          {isTyping && <span className="lucky-caret" aria-hidden="true" />}
        </span>
        <button
          type="button"
          className={`lucky-voice-btn${speakingGreeting ? " is-active" : ""}`}
          onClick={(e) => void speakGreetingAloud(e)}
          title={speakingGreeting ? "Stop Lucky's greeting" : "Hear Lucky say hi"}
          aria-label={speakingGreeting ? "Stop Lucky's greeting" : "Hear Lucky say hi"}
        >
          <Volume2 size={13} />
        </button>
      </div>
    </div>
  );
}
