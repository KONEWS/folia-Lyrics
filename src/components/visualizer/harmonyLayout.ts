import { createContext } from 'react';
import type { MotionValue } from 'framer-motion';

// Keep the live desktop toolbar clearance independent of the lazy harmony renderer.
/** How far below the stage's top the harmony line sits, in the stage's pixels. */
export const HARMONY_TOP_PX = 76;

/**
 * Where the harmony line sits instead. A preview that crops the stage's top (VisPlaygroundSampleStage)
 * moves it so the line keeps its distance below the box's top; the desktop supplies its measured toolbar edge.
 */
export const HarmonyTopContext = createContext<number | MotionValue<number>>(HARMONY_TOP_PX);
