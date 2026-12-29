import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router";

/** How long the box of a shown person blinks; the same as in the styles. */
const BLINK_MS = 2400;

/** A person to show in a view without a new layout (spec 6.1). */
export interface ShowRequest {
  personId: number;
  /** "Go to person", the quick search, or the whole tree opened by the quick search. */
  from: "goTo" | "search" | "opened";
}

/** The family view or the chart on the screen; it shows the person or finds where to. */
let openView: ((personId: number) => void) | null = null;

/** "In tree" of the quick search: in the open view, else in the whole tree (spec 6.1). */
export function useShowInTree(): (personId: number) => void {
  const navigate = useNavigate();
  return useCallback(
    (personId) => {
      if (openView) openView(personId);
      else void navigate("/whole", { state: { show: personId } });
    },
    [navigate],
  );
}

export interface ShowPerson {
  /** Waits until the view has its data; then the view calls `done` or `elsewhere`. */
  request: ShowRequest | null;
  goTo: (personId: number) => void;
  done: () => void;
  /** The person is not in this view: another centre, or the whole tree. */
  elsewhere: () => void;
}

/**
 * The requests to show a person in the view at `base` ("/family", "/whole", …), from
 * "Go to person" and from the quick search.
 */
export function useShowPerson(base: string, centred: number | null): ShowPerson {
  const navigate = useNavigate();
  const { pathname, state } = useLocation();
  const [asked, setAsked] = useState<ShowRequest | null>(null);

  useEffect(() => {
    const show = (personId: number) => setAsked({ personId, from: "search" });
    openView = show;
    return () => {
      if (openView === show) openView = null;
    };
  }, []);

  const opened = useMemo((): ShowRequest | null => {
    const personId = (state as { show?: number } | null)?.show;
    return personId === undefined ? null : { personId, from: "opened" };
  }, [state]);
  const request = asked ?? opened;

  const done = () => {
    setAsked(null);
    // Going back to this page later does not show the person again.
    if (opened) void navigate(pathname, { replace: true, state: null });
  };

  const elsewhere = () => {
    if (!request || request.personId === centred) {
      done();
      return;
    }
    const { personId, from } = request;
    setAsked(null);
    if (from === "goTo" || base === "/family") {
      void navigate(`${base}/${personId}`);
    } else if (base === "/whole") {
      // Not in this whole tree (a separate branch): the one around the person.
      void navigate(`/whole/${personId}`, {
        replace: from === "opened",
        state: { show: personId },
      });
    } else {
      void navigate("/whole", { state: { show: personId } });
    }
  };

  return {
    request,
    goTo: (personId) => setAsked({ personId, from: "goTo" }),
    done,
    elsewhere,
  };
}

export interface Blink {
  personId: number;
  /** Another number starts the animation again. */
  turn: number;
}

/** Whose boxes blink right now, and how to start it. */
export function useBlink(): [Blink | null, (personId: number) => void] {
  const [blink, setBlink] = useState<Blink | null>(null);
  useEffect(() => {
    if (!blink) return;
    const timer = setTimeout(() => setBlink(null), BLINK_MS);
    return () => clearTimeout(timer);
  }, [blink]);
  const start = useCallback(
    (personId: number) => setBlink((last) => ({ personId, turn: (last?.turn ?? 0) + 1 })),
    [],
  );
  return [blink, start];
}
