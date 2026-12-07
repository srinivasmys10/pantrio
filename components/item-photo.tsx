"use client";

import { useState, type CSSProperties } from "react";
import {
  Apple, Archive, Banana, Bean, Beef, Beer, Cake, Candy, Carrot, Cherry, Citrus, Coffee, Cookie, Croissant, CupSoda,
  Cylinder, Droplet, Drumstick, Egg, Fish, Grape, Ham, IceCreamCone, LeafyGreen, Milk, Nut, Package, Pizza, Popcorn,
  Salad, Sandwich, Shell, ShoppingBasket, Snowflake, Soup, SprayCan, Sprout, Wheat, Wine, type LucideIcon,
} from "lucide-react";
import { foodInfo, toneFor, type FoodIconKey } from "@/lib/food";
import { freshness, stockOf, type Stock } from "@/lib/stock";
import type { Item } from "@/lib/types";
import { cn } from "@/lib/utils";

const ICONS: Record<FoodIconKey, LucideIcon> = {
  milk: Milk, egg: Egg, cheese: Archive, yoghurt: Soup, bread: Croissant, apple: Apple, banana: Banana, citrus: Citrus,
  grape: Grape, berry: Cherry, carrot: Carrot, leafy: LeafyGreen, veg: Salad, bean: Bean, nut: Nut, beef: Beef,
  chicken: Drumstick, ham: Ham, fish: Fish, shell: Shell, grain: Wheat, soup: Soup, can: Cylinder, oil: Droplet,
  coffee: Coffee, drink: CupSoda, wine: Wine, beer: Beer, icecream: IceCreamCone, frozen: Snowflake, snack: Popcorn,
  candy: Candy, cookie: Cookie, cake: Cake, pizza: Pizza, sandwich: Sandwich, herb: Sprout, tofu: Package,
  clean: SprayCan, care: Droplet, basket: ShoppingBasket,
};

export function FoodIcon({ name, category, className }: { name: string; category?: string | null; className?: string }) {
  const Icon = ICONS[foodInfo(name, category).icon];
  return <Icon className={className} strokeWidth={1.7} aria-hidden />;
}

/** Round picture (product photo or food icon), no ring. */
export function FoodDisc({
  name,
  category,
  image,
  size = 48,
  faded,
  className,
  style,
}: {
  name: string;
  category?: string | null;
  image?: string | null;
  size?: number;
  faded?: boolean;
  className?: string;
  style?: CSSProperties;
}) {
  const [broken, setBroken] = useState(false);
  // Only https photos (barcode lookups give https). Anything else stored on an item is ignored.
  const safe = !!image && /^https:\/\//i.test(image);
  return (
    <span
      className={cn("grid shrink-0 place-items-center overflow-hidden rounded-full", toneFor(category), faded && "opacity-50 grayscale", className)}
      style={{ width: size, height: size, ...style }}
    >
      {safe && !broken ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={image!} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} className="size-full bg-white object-contain p-[12%]" />
      ) : (
        <FoodIcon name={name} category={category} className="size-[46%]" />
      )}
    </span>
  );
}

/**
 * The item's picture with a ring that empties as it gets used up:
 * full teal = plenty · short mango = running low · dashed grey = probably finished.
 */
export function ItemPhoto({ item, size = 56, stock, className }: { item: Item; size?: number; stock?: Stock; className?: string }) {
  const s = stock ?? stockOf(item);
  const { f, dashed } = freshness(item, s);
  const stroke = size >= 64 ? 4 : 3;
  const r = size / 2 - stroke / 2 - 0.5;
  const c = 2 * Math.PI * r;
  const inset = Math.round(size * 0.13);
  const tone = f > 0.5 ? "text-emerald-600 dark:text-emerald-400" : "text-amber-500";
  const label = dashed ? "probably finished" : f > 0.5 ? "plenty left" : "running low";

  return (
    <span className={cn("relative inline-block shrink-0", className)} style={{ width: size, height: size }} role="img" aria-label={`${item.name}, ${label}`}>
      <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} className="absolute inset-0" aria-hidden>
        {dashed ? (
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" className="stroke-zinc-400" strokeWidth={stroke - 1} strokeDasharray="2 5" strokeLinecap="round" />
        ) : (
          <>
            <circle cx={size / 2} cy={size / 2} r={r} fill="none" className="stroke-zinc-200 dark:stroke-zinc-700" strokeWidth={stroke} />
            <circle
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              stroke="currentColor"
              className={cn(tone, "transition-[stroke-dasharray] duration-500")}
              strokeWidth={stroke}
              strokeLinecap="round"
              strokeDasharray={`${(c * f).toFixed(1)} ${c.toFixed(1)}`}
              transform={`rotate(-90 ${size / 2} ${size / 2})`}
            />
          </>
        )}
      </svg>
      <FoodDisc
        name={item.name}
        category={item.category}
        image={item.image_url}
        size={size - inset * 2}
        faded={dashed}
        className="absolute"
        style={{ top: inset, left: inset }}
      />
    </span>
  );
}

/** Tiny ring for legends. */
export function RingSwatch({ f, dashed }: { f: number; dashed?: boolean }) {
  const size = 16, r = 6, c = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 16 16" width={size} height={size} aria-hidden>
      {dashed ? (
        <circle cx="8" cy="8" r={r} fill="none" className="stroke-zinc-400" strokeWidth="2" strokeDasharray="1.5 3" strokeLinecap="round" />
      ) : (
        <>
          <circle cx="8" cy="8" r={r} fill="none" className="stroke-zinc-200 dark:stroke-zinc-700" strokeWidth="2.5" />
          <circle cx="8" cy="8" r={r} fill="none" stroke="currentColor" className={f > 0.5 ? "text-emerald-600" : "text-amber-500"} strokeWidth="2.5" strokeLinecap="round" strokeDasharray={`${c * f} ${c}`} transform="rotate(-90 8 8)" />
        </>
      )}
    </svg>
  );
}
