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
  LangString editionStayed ${LANG_ENGLISH} "Some files are in use and stayed in this folder:"
  LangString editionGoes ${LANG_PORTUGUESEBR} "Isto remove o ${PRODUCT} com as conversas e configurações dele. O outro Faber deste computador não é tocado."
  LangString editionStayed ${LANG_PORTUGUESEBR} "Alguns arquivos estão em uso e ficaram nesta pasta:"
  LangString editionGoes ${LANG_SPANISH} "Esto quita ${PRODUCT} con sus propias conversaciones y ajustes. El otro Faber de este equipo no se toca."
  LangString editionStayed ${LANG_SPANISH} "Algunos archivos están en uso y se quedaron en esta carpeta:"
  LangString editionGoes ${LANG_FRENCH} "Ceci supprime ${PRODUCT} avec ses propres conversations et réglages. L'autre Faber de cet ordinateur n'est pas touché."
  LangString editionStayed ${LANG_FRENCH} "Des fichiers en cours d'utilisation sont restés dans ce dossier :"
  LangString editionGoes ${LANG_GERMAN} "Dies entfernt ${PRODUCT} mit seinen eigenen Unterhaltungen und Einstellungen. Das andere Faber auf diesem Computer bleibt unberührt."
  LangString editionStayed ${LANG_GERMAN} "Einige Dateien werden noch benutzt und sind in diesem Ordner geblieben:"
!endif
