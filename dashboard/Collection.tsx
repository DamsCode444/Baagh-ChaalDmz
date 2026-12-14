import { useState, useRef } from "react";
import { useQueryClient, useMutation } from "@tanstack/react-query";
import { ArrowRight, Check, LockKeyhole, X } from "lucide-react";
import { Link } from "react-router-dom";
import { api, type Player, type Summary } from "./api";

const items = [
  ["tiger", "Tiger", "bengal", "Royal Bengal", "shadow", "Shadow Tiger", "silver", "Silver Tiger"],
  ["goat", "Goat", "ivory", "Ivory Goat", "jade", "Jade Goat", "bronze", "Bronze Goat"],
  ["board", "Board", "walnut", "Kathmandu Wood", "slate", "Black Stone", "brass", "Antique Brass"],
  ["avatar", "Avatar", "tiger", "Tiger", "goat", "Goat", "peak", "Himalaya"],
  ["frame", "Profile frame", "gold", "Gold", "frost", "Frost", "ember", "Ember"],
  ["effect", "Capture effect", "dust", "Gold Dust", "ice", "Ice", "fire", "Embers"],
];
export function Collection({
  preview,
  user,
  summary,
}: {
  preview?: boolean;
  user?: Player | null;
  summary?: Summary;
}) {
  const [selection, select] = useState([0, 2]);
  const [index, variant] = selection;
  const [slot, label] = items[index],
    item = items[index][variant];
  const dialog = useRef<HTMLDialogElement>(null);
  const client = useQueryClient();
  const equip = useMutation({
    mutationFn: () => api("gear", { slot, item }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["summary"] });
      dialog.current?.close();
    },
  });
  const locked = variant === 6 && (user?.games ?? 0) < 5;
  const current = (i: number) => summary?.gear[items[i][0]] || items[i][2];
  const art = (i: number, id: string) => <span className={"art art" + i + " " + id} aria-hidden />;
  return (
    <section className="collection">
      <div className="heading">
        <h2>{preview ? "My collection" : "Customize your game"}</h2>
        {preview && (
          <Link to="/collection">
            View all <ArrowRight size={16} />
          </Link>
        )}
      </div>
      {items.slice(0, preview ? 1 : items.length).map((row, i) => (
        <div key={row[0]}>
          {!preview && <h3>{row[1]}</h3>}
          <div className="inventory">
            {[0, 1, 2].map((n) => {
              const pos = preview ? n : i;
              const v = preview ? items[pos].indexOf(current(pos), 2) : n * 2 + 2;
              const id = items[pos][v],
                active = current(pos) === id;
              return (
                <button
                  className="item"
                  key={n}
                  onClick={() => {
                    select([pos, v]);
                    equip.reset();
                    dialog.current?.showModal();
                  }}
                >
                  {art(pos, id)}
                  <span className="caption">
                    {items[pos][v + 1]}
                    <small>
                      {preview
                        ? items[pos][1]
                        : active
                          ? "Equipped"
                          : v === 6 && (user?.games ?? 0) < 5
                            ? "Locked"
                            : v === 6
                              ? "Epic"
                              : v === 4
                                ? "Rare"
                                : "Classic"}
                    </small>
                  </span>
                  {active ? (
                    <Check size={16} aria-label="Equipped" className="equipped" />
                  ) : v === 6 && (user?.games ?? 0) < 5 ? (
                    <LockKeyhole size={16} aria-label="Locked" />
                  ) : null}
                  <span className="reveal">
                    {["Classic", "Rare", "Epic"][v / 2 - 1]} · {active ? "Equipped" : "Preview"}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ))}
      <dialog ref={dialog} className="detail" aria-labelledby="piece-title">
        <button aria-label="Close item" className="close" onClick={() => dialog.current?.close()}>
          <X />
        </button>
        {art(index, item)}
        <h2 id="piece-title">{items[index][variant + 1]}</h2>
        <p>
          {label} · {variant === 6 ? "Epic" : variant === 4 ? "Rare" : "Classic"} · Cosmetic only
        </p>
        {equip.isError && <p role="alert">{equip.error.message}</p>}
        {!user ? (
          <a className="primary" href="/?hub=login">
            Sign in to customize
          </a>
        ) : locked ? (
          <p>Finish five ranked games to unlock ({user.games}/5).</p>
        ) : current(index) === item ? (
          <Link className="secondary" to="/collection" onClick={() => dialog.current?.close()}>
            Equipped · Browse collection
          </Link>
        ) : (
          <button disabled={equip.isPending} className="primary" onClick={() => equip.mutate()}>
            Equip {label.toLowerCase()}
          </button>
        )}
      </dialog>
    </section>
  );
}
