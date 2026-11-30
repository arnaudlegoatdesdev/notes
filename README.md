# Notes

Une application personnelle pour les mémos, les photos et les fichiers, organisés en espaces et en salons. Le site mobile et les applications Windows et macOS partagent la même interface.

> Projet personnel développé rapidement à la demande de plusieurs personnes, avec une aide importante de l’IA pour le code, l’interface et la documentation. Il est indépendant de ma formation et de tout travail scolaire. Il ne représente pas une évaluation de mes compétences ou de mon apprentissage.

[Ouvrir Notes](https://notes.flion.fr/) · [Télécharger Windows](https://github.com/arnaudlegoatdesdev/notes/releases/download/v0.4.13/Notes_0.4.13_x64-setup.exe) · [Télécharger macOS](https://github.com/arnaudlegoatdesdev/notes/releases/download/v0.4.13/Notes_0.4.13_universal.dmg)

## Utilisation

Connectez-vous avec Google. Choisissez **Google Drive**, recommandé pour retrouver vos notes sur votre téléphone, ou **Stockage local**. Drive reste facultatif. Les nouveaux espaces ne contiennent aucun salon : créez ceux dont vous avez besoin.

La limite maximale proposée correspond à l’espace libre annoncé par Google. Si le compte dispose de 112 Go libres, vous pouvez choisir jusqu’à 112 Go. Chaque transfert vérifie aussi le quota réel du compte.

Aucun mot de passe Notes n’est demandé. Fermer puis rouvrir Notes conserve la connexion et redonne accès à la copie locale, même hors ligne. Le bouton Déconnexion efface la session mémorisée. Sur un autre appareil, le même compte Google retrouve la configuration Drive et la clé de l’espace lorsque l’autorisation a déjà été accordée. Google peut encore demander un consentement ou une reconnexion. Le mode local ne synchronise pas le téléphone.

Les anciennes données d’essai ne sont pas reprises. La connexion à Notes ne demande aucun mot de passe supplémentaire. Vous pouvez copier des notes vers un autre compte avec une sauvegarde `.notes`.

**Confidentialité.** La clé est conservée sur l’appareil et, en mode Drive, dans le dossier privé de Notes sur votre compte Google. Google peut techniquement accéder à cette clé. Les sauvegardes standard contiennent également la clé. Pour partager vos notes, vous pouvez exporter une copie protégée par mot de passe, chiffrée sous une clé distincte.

## Copier ses notes vers un autre compte Google

Sur le compte de destination, choisissez **Importer une sauvegarde** à la première ouverture ou dans **Paramètres → Stockage**. Sélectionnez votre fichier `.notes`, vérifiez le compte affiché, puis cliquez sur **Copier les notes**. Les espaces copiés s’ajoutent au coffre existant et le compte d’origine garde ses notes. Si le compte de destination a déjà un coffre Drive, ouvrez-le avant de lancer l’import pour intégrer les notes à ce coffre.

Dans **Paramètres → Stockage → Exporter une copie protégée**, vous pouvez conserver le mot de passe généré ou choisir le vôtre. Vous pouvez aussi indiquer plusieurs adresses Google, séparées par des virgules. Notes vérifie l’adresse du compte connecté quand le fichier est ouvert. Le chiffrement dépend du mot de passe. Une personne qui détient le fichier et le mot de passe peut le déchiffrer avec un autre outil. Partagez le mot de passe séparément du fichier.

Sur Windows et macOS, l’accès Google est renouvelé automatiquement. Dans le navigateur, Notes réutilise le jeton Drive tant qu’il est valide. À son expiration, la session Notes et la copie locale restent accessibles. Google demande un clic pour reprendre la synchronisation. [Documentation Google](https://developers.google.com/identity/oauth2/web/guides/use-token-model)

Pour utiliser le stockage d’un autre compte, choisissez **Changer de compte Google** dans la fenêtre de connexion Drive. Connectez-vous ensuite à Notes avec le compte qui possède ce Drive.

Si l’ouverture du site se bloque, l’écran propose de recharger Notes ou d’ouvrir la copie locale. Le lien **Ouvrir sans Drive** utilise les données déjà présentes dans le navigateur. Vous pourrez ensuite reprendre la synchronisation depuis **Paramètres → Stockage**. [Ouvrir sans Drive](https://notes.flion.fr/?sans-drive=1)

## Fonctionnalités

- Salons personnalisables, messages modifiables et supprimables.
- Fichiers, aperçus d’images, zoom, recherche et épingles.
- Ajout de pièces jointes au brouillon par sélection, dépôt ou collage d’images.
- Zoom fluide au curseur, déplacement dans l’image et pincement tactile.
- Photo du compte Google dans le profil et les messages, initiales personnelles en remplacement.
- Aperçus Markdown et texte défilants et repliables dans le fil.
- Salons réorganisables par glisser-déposer, au clavier ou sur mobile.
- Messages rapprochés regroupés visuellement et zone de saisie qui grandit avec le texte.
- Cartes de liens avec titre, description et image si disponibles. Dans le navigateur, repli sur une carte simple quand le site refuse CORS. Les aperçus obtenus dans l’app sont chiffrés et synchronisés avec les notes.
- Ouverture des liens dans le navigateur système sur Windows et macOS.
- Espaces distincts, chacun avec ses salons, sa recherche et une icône ou image personnalisée.
- Seize thèmes, dont Onyx et Néon pour les écrans OLED, choix de police et taille du texte.
- Chiffrement local AES 256 GCM et synchronisation directe avec Google Drive.
- Stockage local seul possible, avec avertissement sur l’absence de synchronisation.
- Fusion automatique des modifications entre ordinateur et téléphone.
- Messages affichés immédiatement, enregistrement local puis synchronisation en arrière-plan.
- Sur Windows et macOS, fermeture après la fin des transferts ; avertissement avant de quitter le navigateur si nécessaire.
- Mises à jour Windows signées et téléchargement direct proposé sur le site sous Windows.

## Hébergement et comptes

Aucun serveur de données ni base de comptes n’est géré par l’auteur. Google vérifie l’identité ; l’application appelle directement ses API. Le sujet Google est conservé dans le coffre chiffré pour l’associer au compte. La session est mémorisée jusqu’à une déconnexion explicite. Dans le navigateur, le profil et les jetons d’accès encore valides sont chiffrés dans IndexedDB avec une clé non exportable. Sur Windows, la connexion et le jeton de renouvellement sont protégés par Windows DPAPI ; sur Mac, ils sont conservés dans le Trousseau macOS.

Le site est statique, construit avec React, TypeScript et Vite. Cloudflare Pages peut le publier depuis ce dépôt : branche `main`, Node 24, commande `npm run build`, sortie `dist`. Le domaine est `notes.flion.fr`. [Configuration](docs/SETUP.md).

## Limites et vérification

La taille des fichiers dépend de l’espace disponible, du quota Notes ou Drive et des capacités de l’appareil. Export regroupé limité à 512 Mio ; l’import cloud est progressif. Les anciennes versions chiffrées restent sur Drive, donc supprimer un message ne purge pas immédiatement toutes ses copies historiques. La synchronisation fusionne les ajouts et les modifications de champs distincts. Deux modifications du même champ sont départagées par leur date, puis de façon déterministe en cas d’égalité. Une suppression prime sur la modification du même élément. Une note nouvelle envoyée dans un salon supprimé sur l’autre appareil conserve ce salon. L’historique cloud garde les versions précédentes.

Le code de chiffrement n’a pas été audité indépendamment. Les tests automatisés ne remplacent pas un essai de connexion avec un vrai compte Google. L’installeur possède une signature de mise à jour Tauri, distincte d’un certificat Windows Authenticode. [Sécurité](SECURITY.md).

## Développement

```sh
npm ci
cp .env.example .env.local
npm run dev
npm test
npm run build
npm run tauri -- dev
```

Node 24 est utilisé en CI. Pour Windows, installez les [prérequis Tauri](https://v2.tauri.app/start/prerequisites/). Les variables OAuth se configurent à la compilation ; les utilisateurs finaux n’ont pas à créer de projet Google.

[Publication Windows](docs/RELEASES.md) · [Architecture](docs/ARCHITECTURE.md) · [Licence MIT](LICENSE)

## macOS

Le DMG universel contient les architectures Intel et Apple Silicon et nécessite macOS 12 ou ultérieur. Glissez Notes dans Applications. Cette première distribution utilise une signature ad hoc, sans notarisation Apple ; macOS peut demander une autorisation à la première ouverture.

Le workflow macOS est déclenché manuellement et ne compile pas Windows. Les mises à jour Mac utilisent `latest-macos.json`, séparé du manifeste Windows. Le code du premier binaire Mac 0.3.2 correspond au tag `mac-v0.3.2`.

### Compatibilité 0.4.0

Les notes existantes sont conservées et leur format est automatiquement actualisé. Mettez les applications à jour sur tous vos ordinateurs pour continuer la synchronisation avec le site. Les anciennes versions ne peuvent pas modifier le nouveau format.

### Version 0.4.2

Les écritures locales n’attendent plus Google Drive. Les actions rapprochées sont regroupées pour l’envoi, avec une vérification toutes les cinq secondes lorsque Notes est visible. Les applications peuvent terminer un transfert fenêtre fermée, puis quitter. En cas d’échec, la fenêtre réapparaît et la copie locale est conservée. Sur le web, le navigateur peut demander confirmation avant de fermer ; les transferts restants reprennent à la prochaine ouverture. Les icônes du site, de Windows et de macOS utilisent un N centré. Le format des notes et les clés restent identiques à la version 0.4.0.

### Version 0.4.3

Le dépôt de fichiers dans le chat envoie un nouveau message sans consommer le brouillon. Le zoom des images suit le point visé avec une animation fluide et prend en charge le pincement. Le profil utilise la photo Google, mémorisée avec la connexion. Les anciens comptes tentent de récupérer leur photo sans imposer une déconnexion ; les initiales sont utilisées si Google n’est pas accessible. Aucun changement du format des notes ni des clés.

### Version 0.4.4

Collez une image dans la zone de saisie avec Ctrl + V ou Cmd + V. Elle est ajoutée aux pièces jointes du message, sans effacer le texte déjà saisi. Envoyez ensuite le message normalement. Le collage de texte reste inchangé.

### Version 0.4.5

Les fichiers déposés rejoignent le brouillon. Vous pouvez ajouter ou retirer des fichiers, écrire une note, puis envoyer le tout ensemble. Plusieurs sélections peuvent alimenter le même brouillon, jusqu’à 100 pièces jointes par message et 25 Mio par fichier. Notes affiche la progression de la préparation et de l’envoi sur Drive. Un message indique que le téléchargement a démarré sur le web ou que le fichier a été enregistré dans l’application de bureau. Les champs de saisie mobile évitent le zoom automatique et les boutons du composeur sont plus grands. L’icône N et les thèmes principaux adoptent le bleu ardoise.

### Version 0.4.6

Dix thèmes s’ajoutent aux six classiques. Les choix d’apparence s’appliquent immédiatement, même pendant une synchronisation Drive. Un appareil sur une version précédente affiche le thème classique associé à la nouvelle palette. Sur Windows, l’installeur actualise l’icône des raccourcis Notes existants sur le Bureau et dans le menu Démarrer.

### Version 0.4.7

Importez une sauvegarde existante vers un autre compte Google. Les espaces, salons et pièces jointes sont copiés dans le compte de destination. Le nouveau coffre peut être synchronisé avec son propre Drive. Une copie protégée a son propre chiffrement et prend en charge une liste facultative de destinataires dans Notes.

### Version 0.4.10

- Windows et macOS ouvrent la boîte d’enregistrement avant de préparer le fichier et affichent sa progression.
- Les fichiers volumineux sont écrits par blocs. Notes confirme l’enregistrement ou affiche l’erreur rencontrée.
- Les gros fichiers chiffrés sont conservés sous une forme adaptée au stockage du navigateur.

### Version 0.4.8

Les pièces jointes peuvent dépasser 25 Mio. La place disponible, le quota et la mémoire de l’appareil déterminent la taille utilisable. Mettez vos appareils à jour avant de synchroniser un fichier de plus de 25 Mio. Les vidéos s’ouvrent dans Notes depuis un message ou l’onglet **Fichiers**, selon les formats pris en charge par l’appareil.

### Version 0.4.11

Notes ouvre la copie locale pendant que Drive se reconnecte. Sur un nouvel appareil, les messages s’ouvrent après la récupération de leurs métadonnées. Les pièces jointes se chargent quand elles deviennent utiles. Le statut distingue l’enregistrement local de la synchronisation Drive.

Notes rouvre votre dernier salon et conserve les brouillons chiffrés et leurs pièces jointes sur cet appareil. Le fil garde sa position de lecture, la recherche ouvre le message trouvé et les images collées affichent une vignette dans la saisie. Les actions principales sont plus faciles à atteindre sur téléphone.

### Version 0.4.12

La sélection dans le fil permet de copier le texte des messages. Les noms, heures, mentions « modifié » et libellés de Notes restent hors de la sélection. Le texte des champs de saisie reste sélectionnable.

### Version 0.4.13

L’onglet **Fichiers** affiche des vignettes extraites des vidéos. Un clic ouvre le lecteur. Les vidéos de plus de 64 Mio obtiennent une vignette à la première ouverture si leur format est lisible sur l’appareil.
