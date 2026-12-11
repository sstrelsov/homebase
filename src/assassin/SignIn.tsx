import { type FormEvent, type ReactNode, useState } from "react";
import css from "./assassin.module.css";
import Paper from "./Paper";

interface SignInProps {
  /** Signs in by the name typed, or throws the reason it can't. */
  submit: (name: string) => Promise<void>;
  foot?: ReactNode;
}

/** The first screen, on the website and in the game: the guest's name. */
const SignIn = ({ submit, foot }: SignInProps) => {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    submit(name).catch((err: Error) => {
      setError(err.message);
      setBusy(false);
    });
  };

  return (
    <Paper foot={foot}>
      <h1 className={css.num}>27</h1>
      <form onSubmit={onSubmit} className={css.form}>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Your name"
          aria-label="Your name"
          autoComplete="name"
          autoCapitalize="words"
          enterKeyHint="go"
          maxLength={40}
          required
          className={css.input}
        />
        <p role="alert" className={css.error}>
          {error}
        </p>
        <button type="submit" disabled={busy} className={css.button}>
          Enter
        </button>
      </form>
    </Paper>
  );
};

export default SignIn;
