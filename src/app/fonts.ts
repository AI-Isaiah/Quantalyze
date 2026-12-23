import { DM_Sans, Instrument_Serif, Geist_Mono } from "next/font/google";

const dmSans = DM_Sans({
  variable: "--font-dm-sans",
  subsets: ["latin"],
});

const instrumentSerif = Instrument_Serif({
  variable: "--font-instrument-serif",
  weight: "400",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

/** The three voices (DESIGN.md), for the two files that render `<html>`. */
export const fontVariables = `${dmSans.variable} ${instrumentSerif.variable} ${geistMono.variable}`;
