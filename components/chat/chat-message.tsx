// components/chat/chat-message.tsx
"use client";

import Link from "next/link";
import { useRef, useState, } from "react";
import ReactMarkdown from "react-markdown";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import {
  FileText,
  ThumbsDown,
  ThumbsUp,
} from "lucide-react";
import { rateChatMessageAction } from "@/app/actions/chat-message-feedback.actions";
import { DataBlockView } from "@/components/chat/data-block";
import { ProposalCard, type ProposalView } from "@/components/chat/proposal-card";
import type { DataBlock } from "@/lib/assistant/data/tools";

type ChatSource = {
  citationId: string;
  knowledgeSourceId: string;
  title: string;
  description: string | null;
  libraryId: string | null;
  libraryName: string | null;
  sourceType: "analysis" | "manual" | "file" | "documento";
  fileName: string | null;
  score: number;
};

type ChatMessageData = {
  id: string;
  role: "user" | "assistant";
  content: string;
  sources: ChatSource[];
  dataBlocks?: DataBlock[];
  proposals?: ProposalView[];
  feedback?: "positive" | "negative" | null;
};

type Props = {
  message: ChatMessageData;
};

type ContentPart =
  | {
      type: "text";
      value: string;
    }
  | {
      type: "citation";
      citationIds: string[];
    };

export function ChatMessage({
  message,
}: Props) {
  const isUser = message.role === "user";

  const [feedback, setFeedback] = useState<
  "positive" | "negative" | null
>(message.feedback ?? null);

const [isSavingFeedback, setIsSavingFeedback] =
  useState(false);

async function handleFeedback(
  rating: "positive" | "negative",
) {
  if (isSavingFeedback) {
    return;
  }

  const previousFeedback = feedback;

  const nextFeedback =
    feedback === rating
      ? null
      : rating;

  setFeedback(nextFeedback);
  setIsSavingFeedback(true);

  try {
    await rateChatMessageAction(
      message.id,
      nextFeedback,
    );
  } catch (error) {
    console.error(error);

    setFeedback(previousFeedback);
  } finally {
    setIsSavingFeedback(false);
  }
}

  if (isUser) {
    return (
      <div className="flex justify-end">
        <p className="max-w-[88%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-slate-100 px-3 py-1.5 text-sm leading-6 text-slate-900">
          {message.content}
        </p>
      </div>
    );
  }

  const feedbackButton = (rating: "positive" | "negative") => (
    <button
      type="button"
      disabled={isSavingFeedback}
      aria-label={rating === "positive" ? "Respuesta útil" : "Respuesta no útil"}
      onClick={() => { void handleFeedback(rating); }}
      className={[
        "flex size-7 items-center justify-center rounded-md transition-colors",
        feedback === rating
          ? rating === "positive" ? "bg-[#0A58FF]/10 text-[#0A58FF]" : "bg-rose-50 text-rose-600"
          : "text-slate-400 hover:bg-slate-100 hover:text-slate-700",
        isSavingFeedback ? "cursor-not-allowed opacity-50" : "",
      ].join(" ")}
    >
      {rating === "positive" ? <ThumbsUp className="size-3.5" /> : <ThumbsDown className="size-3.5" />}
    </button>
  );

  return (
    <div className="group flex gap-2">
      <img src="/email/logo-mark.png" alt="" width={20} height={20} className="mt-0.5 size-5 shrink-0 rounded-[5px]" />
      <div className="min-w-0 flex-1">
        <AssistantMessageContent text={message.content} sources={message.sources} />

        {message.dataBlocks?.map((block) => (
          <DataBlockView key={block.id} block={block} />
        ))}

        {message.proposals?.map((proposal) => (
          <ProposalCard key={proposal.id} messageId={message.id} proposal={proposal} />
        ))}

        <ConsultedArticles message={message} />

        <div className={["mt-1 flex items-center gap-0.5 transition-opacity", feedback ? "" : "opacity-0 group-hover:opacity-100 focus-within:opacity-100"].join(" ")}>
          {feedbackButton("positive")}
          {feedbackButton("negative")}
        </div>
      </div>
    </div>
  );
}

function AssistantMessageContent({
  text,
  sources,
}: {
  text: string;
  sources: ChatSource[];
}) {
  const parts = splitCitationGroups(text);

  return (
    <div className="min-w-0 text-sm leading-6 text-slate-800">
      {parts.map((part, index) => {
        if (part.type === "citation") {
          const source = findFirstSource(
            part.citationIds,
            sources,
          );

          if (!source) {
            return null;
          }

          return (
            <InlineSourceReference
              key={`citation-${index}`}
              source={source}
            />
          );
        }

        return (
          <MarkdownContent
            key={`text-${index}`}
            content={part.value}
          />
        );
      })}
    </div>
  );
}

function MarkdownContent({
  content,
}: {
  content: string;
}) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkMath]}
      rehypePlugins={[rehypeKatex]}
      components={{
        p({ children }) {
          return (
            <p className="mb-2 whitespace-pre-wrap last:mb-0">
              {children}
            </p>
          );
        },

        h1({ children }) {
          return (
            <h1 className="mb-2 mt-3 text-base font-semibold first:mt-0">
              {children}
            </h1>
          );
        },

        h2({ children }) {
          return (
            <h2 className="mb-1.5 mt-3 text-[15px] font-semibold first:mt-0">
              {children}
            </h2>
          );
        },

        h3({ children }) {
          return (
            <h3 className="mb-1 mt-2.5 text-sm font-semibold first:mt-0">
              {children}
            </h3>
          );
        },

        strong({ children }) {
          return (
            <strong className="font-semibold text-slate-900">
              {children}
            </strong>
          );
        },

        em({ children }) {
          return (
            <em className="italic">
              {children}
            </em>
          );
        },

        ul({ children }) {
          return (
            <ul className="mb-2 list-disc space-y-0.5 pl-5 last:mb-0">
              {children}
            </ul>
          );
        },

        ol({ children }) {
          return (
            <ol className="mb-2 list-decimal space-y-0.5 pl-5 last:mb-0">
              {children}
            </ol>
          );
        },

        li({ children }) {
          return (
            <li className="pl-0.5 marker:text-slate-400">
              {children}
            </li>
          );
        },

        blockquote({ children }) {
          return (
            <blockquote className="my-2 rounded-r-lg border-l-2 border-amber-400 bg-amber-50/60 py-1.5 pl-3 pr-2 text-slate-700">
              {children}
            </blockquote>
          );
        },

        code({
          className,
          children,
          ...props
        }) {
          const isBlockCode =
            className?.startsWith("language-");

          if (isBlockCode) {
            return (
              <code
                className={`${className ?? ""} block overflow-x-auto rounded-lg bg-muted px-4 py-3 font-mono text-xs leading-6`}
                {...props}
              >
                {children}
              </code>
            );
          }

          return (
            <code
              className="rounded bg-muted px-1.5 py-0.5 font-mono text-[0.9em]"
              {...props}
            >
              {children}
            </code>
          );
        },

        pre({ children }) {
          return (
            <pre className="my-3 overflow-x-auto">
              {children}
            </pre>
          );
        },

        table({ children }) {
          return (
            <div className="my-3 w-full overflow-x-auto">
              <table className="w-full border-collapse text-xs">
                {children}
              </table>
            </div>
          );
        },

        thead({ children }) {
          return (
            <thead className="bg-muted/60">
              {children}
            </thead>
          );
        },

        th({ children }) {
          return (
            <th className="border border-border px-3 py-2 text-left font-semibold">
              {children}
            </th>
          );
        },

        td({ children }) {
          return (
            <td className="border border-border px-3 py-2 align-top">
              {children}
            </td>
          );
        },

        a({
          href,
          children,
        }) {
          // Links inside the app (a table in Analítica…) open in a new tab, so the chat stays where it is.
          if (href?.startsWith("/")) {
            return (
              <Link href={href} target="_blank" rel="noopener" className="font-medium text-[#0A58FF] hover:underline">
                {children}
              </Link>
            );
          }
          return (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-[#0A58FF] underline underline-offset-2"
            >
              {children}
            </a>
          );
        },
      }}
    >
      {content}
    </ReactMarkdown>
  );
}

function InlineSourceReference({
  source,
}: {
  source: ChatSource;
}) {
  const [isOpen, setIsOpen] = useState(false);

  const closeTimeoutRef =
    useRef<ReturnType<typeof setTimeout> | null>(
      null,
    );

  const documentName =
    source.fileName ?? source.title;

  const hasDocument = Boolean(source.fileName);

  function openTooltip() {
    if (closeTimeoutRef.current) {
      clearTimeout(closeTimeoutRef.current);
      closeTimeoutRef.current = null;
    }

    setIsOpen(true);
  }

  function scheduleCloseTooltip() {
    if (closeTimeoutRef.current) {
      clearTimeout(closeTimeoutRef.current);
    }

    closeTimeoutRef.current = setTimeout(() => {
      setIsOpen(false);
      closeTimeoutRef.current = null;
    }, 1500);
  }

  return (
    <span
      className="relative ml-1 inline-flex align-middle"
      onMouseEnter={openTooltip}
      onMouseLeave={scheduleCloseTooltip}
    >
      <button
        type="button"
        aria-label={`Ver fuente: ${documentName}`}
        onClick={() => {
          setIsOpen((current) => !current);
        }}
        onFocus={openTooltip}
        onBlur={scheduleCloseTooltip}
        className="
          inline-flex h-6 w-6 items-center justify-center
          rounded-md border border-primary/20
          bg-primary/5 transition-colors
          hover:bg-primary/10
        "
      >
        {hasDocument ? (
          <img
            src="/icons/files/pdf.png"
            alt="Documento PDF"
            width={16}
            height={16}
            className="block h-4 w-4 object-contain"
          />
        ) : (
          <FileText className="h-4 w-4 text-primary" />
        )}
      </button>

      {isOpen && (
        <span
          className="
            absolute bottom-[calc(100%+6px)] left-1/2
            z-[100] w-72 -translate-x-1/2
            rounded-xl border border-border
            bg-popover p-3 text-left
            text-xs font-normal text-popover-foreground
            shadow-xl
          "
          onMouseEnter={openTooltip}
          onMouseLeave={scheduleCloseTooltip}
        >
          <span className="block text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
            {hasDocument
              ? "Documento consultado"
              : "Artículo consultado"}
          </span>

          <span className="mt-1 block select-text font-medium leading-5">
            {documentName}
          </span>

          <span className="mt-1 block select-text text-[11px] text-muted-foreground">
            Artículo: {source.title}
          </span>

          <Link
            href={source.sourceType === "documento" ? `/documentacion?doc=${source.knowledgeSourceId}` : `/knowledge/${source.knowledgeSourceId}`}
            className="
              mt-2 inline-flex font-semibold
              text-primary hover:underline
              hover:underline-offset-2
            "
          >
            Abrir artículo
          </Link>
        </span>
      )}
    </span>
  );
}

function ConsultedArticles({
  message,
}: {
  message: ChatMessageData;
}) {
  const citedIds = extractCitationIds(
    message.content,
  );

  const citedSources = message.sources.filter(
    (source) =>
      citedIds.has(source.citationId),
  );

  const articles =
    getUniqueConsultedArticles(citedSources);

  if (articles.length === 0) {
    return null;
  }

  return (
    <div className="mt-3 border-t border-border/60 pt-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {articles.map((article) => (
          <button
            key={article.knowledgeSourceId}
            type="button"
            className="
              inline-flex items-center gap-1.5
              text-[10px] italic
              text-muted-foreground
              transition-colors
              hover:text-foreground
            "
          >
            <FileText className="h-3 w-3 shrink-0 text-primary" />

            <span>
              {article.title}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

function splitCitationGroups(
  text: string,
): ContentPart[] {
  const pattern =
    /((?:\s*\[F\d+\]\s*)+)/g;

  const rawParts = text.split(pattern);
  const parts: ContentPart[] = [];

  for (const rawPart of rawParts) {
    if (!rawPart) {
      continue;
    }

    const matches = Array.from(
      rawPart.matchAll(/\[(F\d+)\]/g),
    );

    if (matches.length === 0) {
      parts.push({
        type: "text",
        value: rawPart,
      });

      continue;
    }

    const citationIds = matches.map(
      (match) => match[1],
    );

    parts.push({
      type: "citation",
      citationIds,
    });
  }

  return parts;
}

function findFirstSource(
  citationIds: string[],
  sources: ChatSource[],
) {
  for (const citationId of citationIds) {
    const source = sources.find(
      (candidate) =>
        candidate.citationId === citationId,
    );

    if (source) {
      return source;
    }
  }

  return null;
}

function getUniqueConsultedArticles(
  sources: ChatSource[],
) {
  const uniqueArticles = new Map<
    string,
    ChatSource
  >();

  for (const source of sources) {
    if (
      uniqueArticles.has(
        source.knowledgeSourceId,
      )
    ) {
      continue;
    }

    uniqueArticles.set(
      source.knowledgeSourceId,
      source,
    );
  }

  return Array.from(
    uniqueArticles.values(),
  );
}

function extractCitationIds(
  text: string,
) {
  const citationIds = new Set<string>();
  const pattern = /\[(F\d+)\]/g;

  let match = pattern.exec(text);

  while (match) {
    citationIds.add(match[1]);
    match = pattern.exec(text);
  }

  return citationIds;
}