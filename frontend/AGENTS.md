# Front mobile — Recall People

Application Expo (React Native, TypeScript strict, React Compiler). Les consignes communes au dépôt sont dans `../AGENTS.md`.

## Où vit quoi

| Dossier | Contenu |
|---|---|
| `app/` | Routes Expo Router : chaque fichier est un écran, `_layout.tsx` définit la navigation |
| `components/<fonctionnalité>/` | Composants d'une fonctionnalité |
| `components/ui/` | Composants génériques partagés |
| `services/` | Accès aux données : SQLite locale, synchronisation, notifications, RevenueCat |
| `stores/` | État global Zustand, un store par domaine |
| `lib/` | Authentification, configuration, gestion des erreurs, base de données |
| `constants/theme.ts` | `Colors`, `Spacing`, `BorderRadius`, `Typography`, `Fonts`, `Shadows` |
| `locales/` | Traductions : fr, en, es, it, de |

L'authentification est maison (`lib/auth.ts`) : jetons du backend gardés dans Expo SecureStore, connexion par e-mail, Google ou Apple.

## Interdits

- **Noms de modèles LLM** : ne jamais les changer, le choix est fait par Clément.
- **NativeWind et Tailwind** : source de bugs de style. `StyleSheet.create()` ou styles inline, avec les valeurs de `@/constants/theme.ts`. Les quelques `className` restants sont des restes à ne pas copier.
- **SafeAreaView** : `View` et `useSafeAreaInsets()`.
- **`useEffect`** pour charger des données, dériver un état ou réagir à un événement : TanStack Query, calcul au rendu, gestionnaire d'événement. Il reste permis pour s'abonner à une API externe.
- **`any`, `as any`, `@ts-ignore`** : types explicites, partagés dans `@/types/`.
- **Classes**, sauf pour étendre `Error`.
- **Noms abrégés**, y compris dans `map`, `filter` et `reduce` (pas de `c` pour `contact`).
- **Plus de cinq props** sur un composant : le découper, ou passer un objet.

## Obligatoire

- Toute chaîne visible est traduite dans les cinq langues de `locales/`, erreurs d'API et de validation comprises.
- Un nouveau composant ou écran reste sous 350 lignes.
- Une mutation qui change des données confirme le résultat par un toast `sonner-native` quand cela aide l'utilisateur.
- Zustand : un sélecteur par valeur (`useAuthStore((state) => state.user)`), jamais le store entier.
