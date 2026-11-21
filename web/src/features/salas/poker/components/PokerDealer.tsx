/**
 * Crupiê atrás da ribalta. A plaquinha "DEALER" fica presa na borda, como se
 * fosse parafusada na mesa — dois pontos nos cantos fazem esse papel.
 */
export function PokerDealer() {
  return (
    <div className="poker-dealer pointer-events-none absolute left-1/2 z-0 -translate-x-1/2">
      <img
        src="/images/poker/dealer.webp"
        alt="Crupiê da Sala M7"
        className="h-full w-full object-contain object-bottom drop-shadow-[0_12px_18px_#000]"
      />
      <span className="poker-dealer-plate" aria-hidden="true">
        <i className="poker-dealer-screw poker-dealer-screw-l" />
        DEALER
        <i className="poker-dealer-screw poker-dealer-screw-r" />
      </span>
    </div>
  );
}
