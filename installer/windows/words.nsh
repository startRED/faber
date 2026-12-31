; The installer's own sentences; NSIS brings the rest in each language. Written by hand, like ui/locales.
!macro Words id closeFaber otherFolder alreadyInstalling noRoom desktopShortcut deleteData heldBy held
  LangString closeFaber ${LANG_${id}} "${closeFaber}"
  LangString otherFolder ${LANG_${id}} "${otherFolder}"
  LangString alreadyInstalling ${LANG_${id}} "${alreadyInstalling}"
  LangString noRoom ${LANG_${id}} "${noRoom}"
  LangString desktopShortcut ${LANG_${id}} "${desktopShortcut}"
  LangString deleteData ${LANG_${id}} "${deleteData}"
  LangString heldBy ${LANG_${id}} "${heldBy}"
  LangString held ${LANG_${id}} "${held}"
!macroend

!insertmacro Words ENGLISH \
  "Faber is open. Press OK to close it and go on." \
  "Choose another folder: Faber cannot be installed here." \
  "Faber is already being installed." \
  "There is not enough room on this disk to install Faber." \
  "Create a desktop shortcut" \
  "Delete the application data" \
  "$Holder has a file of Faber open, so nothing was changed. Close it and try again." \
  "Another program has a file of Faber open, so nothing was changed. Close it and try again."
!insertmacro Words PORTUGUESEBR \
  "O Faber está aberto. Aperte OK para fechar e continuar." \
  "Escolha outra pasta: o Faber não pode ser instalado nesta." \
  "O Faber já está sendo instalado." \
  "Não há espaço suficiente neste disco para instalar o Faber." \
  "Criar um atalho na área de trabalho" \
  "Apagar os dados do aplicativo" \
  "$Holder está com um arquivo do Faber aberto, então nada foi alterado. Feche esse programa e tente de novo." \
  "Outro programa está com um arquivo do Faber aberto, então nada foi alterado. Feche esse programa e tente de novo."
!insertmacro Words SPANISH \
  "Faber está abierto. Pulsa Aceptar para cerrarlo y seguir." \
  "Elige otra carpeta: Faber no se puede instalar en esta." \
  "Faber ya se está instalando." \
  "No hay espacio suficiente en este disco para instalar Faber." \
  "Crear un acceso directo en el escritorio" \
  "Eliminar los datos de la aplicación" \
  "$Holder tiene abierto un archivo de Faber, así que no se ha cambiado nada. Cierra ese programa e inténtalo de nuevo." \
  "Otro programa tiene abierto un archivo de Faber, así que no se ha cambiado nada. Ciérralo e inténtalo de nuevo."
!insertmacro Words FRENCH \
  "Faber est ouvert. Appuyez sur OK pour le fermer et continuer." \
  "Choisissez un autre dossier : Faber ne peut pas être installé dans celui-ci." \
  "Faber est déjà en cours d'installation." \
  "Il n'y a pas assez de place sur ce disque pour installer Faber." \
  "Créer un raccourci sur le bureau" \
  "Supprimer les données de l'application" \
  "$Holder a ouvert un fichier de Faber : rien n'a été changé. Fermez ce programme et réessayez." \
  "Un autre programme a ouvert un fichier de Faber : rien n'a été changé. Fermez-le et réessayez."
!insertmacro Words GERMAN \
  "Faber ist geöffnet. Mit OK wird es geschlossen und die Installation fortgesetzt." \
  "Wählen Sie einen anderen Ordner: Hier kann Faber nicht installiert werden." \
  "Faber wird bereits installiert." \
  "Auf diesem Datenträger ist nicht genug Platz, um Faber zu installieren." \
  "Eine Verknüpfung auf dem Desktop erstellen" \
  "Die Anwendungsdaten löschen" \
  "$Holder hat eine Datei von Faber geöffnet, deshalb wurde nichts geändert. Schließen Sie dieses Programm und versuchen Sie es noch einmal." \
  "Ein anderes Programm hat eine Datei von Faber geöffnet, deshalb wurde nichts geändert. Schließen Sie es und versuchen Sie es noch einmal."

!ifdef EDITION
  LangString editionGoes ${LANG_ENGLISH} "This removes ${PRODUCT} with its own conversations and settings. The other Faber on this computer is not touched."
  LangString editionWork ${LANG_ENGLISH} "Changes made in ${PRODUCT} to your projects that you have not brought over yet are deleted too, and cannot be brought back.$\n$\nTo keep them, press Cancel, open ${PRODUCT} and bring them over first."
  LangString editionStayed ${LANG_ENGLISH} "Some files are in use and stayed in this folder:"
  LangString editionGoes ${LANG_PORTUGUESEBR} "Isto remove o ${PRODUCT} com as conversas e configurações dele. O outro Faber deste computador não é tocado."
  LangString editionWork ${LANG_PORTUGUESEBR} "As mudanças feitas no ${PRODUCT} em seus projetos e que você ainda não trouxe para o projeto também são apagadas, e não dá para recuperar.$\n$\nPara ficar com elas, aperte Cancelar, abra o ${PRODUCT} e traga as mudanças antes."
  LangString editionStayed ${LANG_PORTUGUESEBR} "Alguns arquivos estão em uso e ficaram nesta pasta:"
  LangString editionGoes ${LANG_SPANISH} "Esto quita ${PRODUCT} con sus propias conversaciones y ajustes. El otro Faber de este equipo no se toca."
  LangString editionWork ${LANG_SPANISH} "Los cambios hechos en ${PRODUCT} en tus proyectos que todavía no llevaste al proyecto también se borran, y no se pueden recuperar.$\n$\nPara conservarlos, pulsa Cancelar, abre ${PRODUCT} y llévalos al proyecto antes."
  LangString editionStayed ${LANG_SPANISH} "Algunos archivos están en uso y se quedaron en esta carpeta:"
  LangString editionGoes ${LANG_FRENCH} "Ceci supprime ${PRODUCT} avec ses propres conversations et réglages. L'autre Faber de cet ordinateur n'est pas touché."
  LangString editionWork ${LANG_FRENCH} "Les modifications faites dans ${PRODUCT} sur vos projets et que vous n'avez pas encore intégrées au projet sont supprimées aussi, sans retour possible.$\n$\nPour les garder, cliquez sur Annuler, ouvrez ${PRODUCT} et intégrez-les d'abord."
  LangString editionStayed ${LANG_FRENCH} "Des fichiers en cours d'utilisation sont restés dans ce dossier :"
  LangString editionGoes ${LANG_GERMAN} "Dies entfernt ${PRODUCT} mit seinen eigenen Unterhaltungen und Einstellungen. Das andere Faber auf diesem Computer bleibt unberührt."
  LangString editionWork ${LANG_GERMAN} "Änderungen an deinen Projekten, die in ${PRODUCT} gemacht und noch nicht ins Projekt übernommen wurden, werden auch gelöscht und lassen sich nicht wiederherstellen.$\n$\nUm sie zu behalten, klicke auf Abbrechen, öffne ${PRODUCT} und übernimm sie zuerst."
  LangString editionStayed ${LANG_GERMAN} "Einige Dateien werden noch benutzt und sind in diesem Ordner geblieben:"
!endif

; The page about the data, on the first install only.
!ifndef EDITION
!macro DataWords id dataTitle dataAsked dataWhy dataFolder otherData dataFailed
  LangString dataTitle ${LANG_${id}} "${dataTitle}"
  LangString dataAsked ${LANG_${id}} "${dataAsked}"
  LangString dataWhy ${LANG_${id}} "${dataWhy}"
  LangString dataFolder ${LANG_${id}} "${dataFolder}"
  LangString otherData ${LANG_${id}} "${otherData}"
  LangString dataFailed ${LANG_${id}} "${dataFailed}"
!macroend
!insertmacro DataWords ENGLISH \
  "Where Faber keeps its data" \
  "Conversations, project copies, tools and settings." \
  "This is where everything you make in Faber is kept, and it can grow to many GB. If you are not sure, just go on. You can move Faber later in Settings, General." \
  "Folder for the data" \
  "Choose another folder for the data: an empty one, on a disk of this computer, that is not the program's own folder." \
  "Faber was installed, but its data stays in the usual place because the folder you chose could not be used. You can move it in Settings, General."
!insertmacro DataWords PORTUGUESEBR \
  "Onde o Faber guarda os dados" \
  "Conversas, cópias de projeto, ferramentas e configurações." \
  "Tudo o que você fizer no Faber fica aqui, e pode chegar a muitos GB. Se não tiver certeza, é só avançar. Depois dá para mudar o Faber de lugar em Configurações, Geral." \
  "Pasta dos dados" \
  "Escolha outra pasta para os dados: vazia, em um disco deste computador e diferente da pasta do programa." \
  "O Faber foi instalado, mas os dados ficam no lugar padrão, porque não deu para usar a pasta escolhida. Dá para mudar em Configurações, Geral."
!insertmacro DataWords SPANISH \
  "Dónde guarda Faber los datos" \
  "Conversaciones, copias de proyectos, herramientas y ajustes." \
  "Aquí se guarda todo lo que hagas en Faber, y puede llegar a ocupar muchos GB. Si no lo tienes claro, sigue adelante. Después puedes mover Faber en Ajustes, General." \
  "Carpeta de los datos" \
  "Elige otra carpeta para los datos: vacía, en un disco de este equipo y distinta de la carpeta del programa." \
  "Faber se ha instalado, pero los datos se quedan en el lugar habitual porque no se pudo usar la carpeta elegida. Puedes moverlos en Ajustes, General."
!insertmacro DataWords FRENCH \
  "Où Faber garde ses données" \
  "Conversations, copies de projets, outils et réglages." \
  "Tout ce que vous faites dans Faber est gardé ici et peut occuper beaucoup de Go. En cas de doute, continuez simplement. Vous pourrez déplacer Faber plus tard dans Réglages, Général." \
  "Dossier des données" \
  "Choisissez un autre dossier pour les données : vide, sur un disque de cet ordinateur et différent du dossier du programme." \
  "Faber est installé, mais ses données restent à l'emplacement habituel, car le dossier choisi n'a pas pu être utilisé. Vous pouvez les déplacer dans Réglages, Général."
!insertmacro DataWords GERMAN \
  "Wo Faber seine Daten aufbewahrt" \
  "Unterhaltungen, Projektkopien, Werkzeuge und Einstellungen." \
  "Hier liegt alles, was Sie in Faber machen, und das können viele GB werden. Wenn Sie unsicher sind, machen Sie einfach weiter. Später können Sie Faber unter Einstellungen, Allgemein verschieben." \
  "Ordner für die Daten" \
  "Wählen Sie einen anderen Ordner für die Daten: leer, auf einem Datenträger dieses Computers und nicht der Ordner des Programms." \
  "Faber ist installiert, aber die Daten bleiben am üblichen Ort, weil der gewählte Ordner nicht verwendet werden konnte. Sie können sie unter Einstellungen, Allgemein verschieben."
!endif
