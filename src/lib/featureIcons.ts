import {
  BookOpen, CheckCircle, Users, Heart, Star, Sparkles, Leaf, Sun, Compass, MessageCircle,
  Lightbulb, Shield, Target, Smile, Mountain, Feather, Calendar, Video, Coffee, HandHeart,
  type LucideIcon,
} from 'lucide-react';

/** Curated icons for the start page's points (selectable in admin, stored as a key in site_content; names: `featureIcons.<key>` in the admin texts). */
export const FEATURE_ICONS: Record<string, { icon: LucideIcon }> = {
  BookOpen:      { icon: BookOpen },
  CheckCircle:   { icon: CheckCircle },
  Users:         { icon: Users },
  Heart:         { icon: Heart },
  HandHeart:     { icon: HandHeart },
  Star:          { icon: Star },
  Sparkles:      { icon: Sparkles },
  Leaf:          { icon: Leaf },
  Sun:           { icon: Sun },
  Mountain:      { icon: Mountain },
  Feather:       { icon: Feather },
  Compass:       { icon: Compass },
  Target:        { icon: Target },
  Lightbulb:     { icon: Lightbulb },
  Shield:        { icon: Shield },
  Smile:         { icon: Smile },
  MessageCircle: { icon: MessageCircle },
  Calendar:      { icon: Calendar },
  Video:         { icon: Video },
  Coffee:        { icon: Coffee },
};

/** Default icon per point (1–3) when nothing is chosen in admin. */
export const DEFAULT_FEATURE_ICONS = ['BookOpen', 'CheckCircle', 'Users'] as const;

export function resolveFeatureIcon(key: string | undefined, index: number): LucideIcon {
  return FEATURE_ICONS[key ?? '']?.icon ?? FEATURE_ICONS[DEFAULT_FEATURE_ICONS[index]].icon;
}
