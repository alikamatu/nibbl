"use client";

import { useEffect, useState } from "react";
import { Alert, Button, ChipGroup, Field, Input, Textarea } from "@/components/ui";
import { IconCheckCircle } from "@/components/ui/icons";
import { auth, readSession } from "@/lib/session";

type Topic = "account" | "billing" | "setup" | "bug" | "other";
const topics: { value: Topic; label: string }[] = [
  { value: "account", label: "Signing in" },
  { value: "setup", label: "Setting up" },
  { value: "billing", label: "Billing" },
  { value: "bug", label: "Something's broken" },
  { value: "other", label: "Something else" },
];

const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function SupportForm() {
  const [topic, setTopic] = useState<Topic>("account");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [website, setWebsite] = useState(""); // honeypot: people never see it
  const [errors, setErrors] = useState<{ name?: string; email?: string; message?: string }>({});
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  // Signed in? Fill in who's asking.
  useEffect(() => {
    const s = readSession();
    if (s) {
      setName(s.staff.name || "");
      setEmail(s.staff.email || "");
    }
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    const found: typeof errors = {};
    if (!name.trim()) found.name = "Add your name.";
    if (!emailRe.test(email.trim())) found.email = "Enter an email we can reply to.";
    if (message.trim().length < 10)
      found.message = "Tell us a little more, at least 10 characters.";
    setErrors(found);
    if (Object.keys(found).length) return;
    setBusy(true);
    try {
      await auth.support({
        name: name.trim(),
        email: email.trim(),
        topic,
        message: message.trim(),
        website,
      });
      setSent(true);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "That didn't go through. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  if (sent) {
    return (
      <div className="support-card" role="status">
        <span
          className="auth-badge"
          aria-hidden="true"
          style={{
            display: "grid",
            placeItems: "center",
            width: 64,
            height: 64,
            borderRadius: 22,
            background: "#c8f34d",
          }}
        >
          <IconCheckCircle size={30} />
        </span>
        <h2 className="mt-6 text-[28px] font-bold leading-tight tracking-tight">Message sent.</h2>
        <p className="mt-3 text-slate">
          We&apos;ll reply to <strong className="text-midnight">{email}</strong>, usually within one
          working day.
        </p>
        <Button
          variant="soft"
          className="mt-6"
          onClick={() => {
            setSent(false);
            setMessage("");
          }}
        >
          Send another message
        </Button>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="support-card grid gap-6" noValidate>
      {err ? <Alert tone="error">{err}</Alert> : null}
      <div>
        <p className="u-label mb-2" aria-hidden="true">
          What&apos;s it about?
        </p>
        <ChipGroup
          label="What's it about?"
          value={topic}
          onChange={setTopic}
          options={topics}
          className="flex-wrap"
        />
      </div>
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Your name" error={errors.name}>
          <Input
            autoComplete="name"
            maxLength={80}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Field label="Email" error={errors.email}>
          <Input
            type="email"
            autoComplete="email"
            inputMode="email"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={254}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
      </div>
      <Field
        label="How can we help?"
        error={errors.message}
        hint="Include your restaurant's name and what you expected to happen. Never send a password."
      >
        <Textarea
          height={160}
          maxLength={4000}
          showCount
          value={message}
          onChange={(e) => setMessage(e.target.value)}
        />
      </Field>
      <div className="hp-field" aria-hidden="true">
        <label>
          Website
          <input
            tabIndex={-1}
            autoComplete="off"
            value={website}
            onChange={(e) => setWebsite(e.target.value)}
          />
        </label>
      </div>
      <Button
        type="submit"
        size="lg"
        loading={busy}
        className="w-full sm:w-auto sm:justify-self-start"
      >
        Send message
      </Button>
    </form>
  );
}
