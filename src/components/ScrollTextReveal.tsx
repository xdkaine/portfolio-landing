"use client";

import { motion, useScroll, useTransform } from "motion/react";
import { useReducedMotion } from "@/lib/useReducedMotion";
import { useRef } from "react";

/**
 * ScrollTextReveal — text that reveals word-by-word (or character-by-character)
 * as the user scrolls. Each word/character goes from dim/transparent to full
 * opacity based on its position in the scroll timeline.
 *
 * Similar to Apple's product page text reveals.
 */

interface ScrollTextRevealProps {
  /** The text to reveal */
  text: string;
  /** Reveal per word or per character */
  mode?: "word" | "character";
  /** Additional tailwind classes for the container */
  className?: string;
  /** Classes for each individual word/char span */
  itemClassName?: string;
  /** Scroll offset config: when to start/end the reveal relative to the element */
  startOffset?: string;
  endOffset?: string;
}

export function ScrollTextReveal({
  text,
  mode = "word",
  className = "",
  itemClassName = "",
  startOffset = "start 80%",
  endOffset = "end 20%",
}: ScrollTextRevealProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const shouldReduceMotion = useReducedMotion();

  const { scrollYProgress } = useScroll({
    target: containerRef,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    offset: [startOffset, endOffset] as any,
  });

  const items = mode === "word" ? text.split(" ") : text.split("");

  return (
    <div ref={containerRef} className={`flex flex-wrap ${className}`}>
      {items.map((item, i) => (
        <Word
          key={`${item}-${i}`}
          text={item}
          index={i}
          total={items.length}
          progress={scrollYProgress}
          isWord={mode === "word"}
          className={itemClassName}
          shouldReduceMotion={Boolean(shouldReduceMotion)}
        />
      ))}
    </div>
  );
}

// Animated token unit used by word and character reveal modes.

interface WordProps {
  text: string;
  index: number;
  total: number;
  progress: ReturnType<typeof useScroll>["scrollYProgress"];
  isWord: boolean;
  className: string;
  shouldReduceMotion: boolean;
}

function Word({ text, index, total, progress, isWord, className, shouldReduceMotion }: WordProps) {
  // Divide progress evenly so tokens reveal in a predictable sequence.
  const start = index / total;
  const end = (index + 1) / total;

  const opacity = useTransform(progress, [start, end], [0.15, 1]);
  const y = useTransform(progress, [start, end], [4, 0]);

  return (
    <motion.span
      className={`inline-block transition-colors ${className}`}
      style={shouldReduceMotion ? { opacity: 1, y: 0 } : { opacity, y }}
    >
      {text}
      {isWord && "\u00A0"}
    </motion.span>
  );
}
