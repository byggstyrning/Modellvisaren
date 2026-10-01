Modellvisaren
=============

Opens IFC models and shows the properties of the element you click. The model
is read and drawn locally on your machine - no model leaves the computer.


HOW TO INSTALL
--------------

1. Extract the WHOLE zip file to a folder. Do not run it from inside the zip
   viewer: the installer needs all the files next to each other.

2. Double-click  Install.cmd

3. Windows asks for administrator rights. Answer yes.

That is all. The app is called "Modellvisaren" in the Start menu.


WHY DOES IT ASK FOR ADMIN?
--------------------------

The app is signed with a self-signed certificate rather than a purchased one.
Windows will not install a package whose signature it does not recognise, so
the certificate has to be trusted first - and that requires admin. It happens
once per machine.

The installer does three things:
  1. Trusts the certificate
  2. Installs the Microsoft.WindowsAppRuntime framework (included in the zip)
  3. Installs the app

Nothing is downloaded during the installation. Everything needed is in the zip.


UPDATES
-------

You install from this zip once. After that the app updates itself: at start it
asks GitHub whether a newer version exists and offers it, and Settings has a
button that does the same. Updating needs no administrator rights. That
question is the only thing the app ever sends over the network.


REQUIREMENTS
------------

  Windows      Windows 10 version 2004 (build 19041) or later, x64.
               Windows 11 works. The model view uses Microsoft Edge WebView2,
               which current Windows 10 and Windows 11 already have.

  Input        IFC files (.ifc). Nothing else has to be installed: no Revit,
               no other modelling software.


IF IT DOES NOT WORK
-------------------

"The script could not be run"
    You are probably running from inside the zip viewer. Extract the folder
    first.

"Could not obtain administrator rights"
    Right-click Install.cmd and choose "Run as administrator".

"The framework is in use by an app running right now"
    Close open apps and run Install.cmd again.

The app starts but no model is shown
    Microsoft Edge WebView2 may be missing on an older Windows 10. Install the
    "WebView2 Runtime" from Microsoft's website and start the app again.

Windows SmartScreen may warn that the file is unrecognised. That is because the
certificate was not purchased from an authority Microsoft knows, not because
anything is wrong with the file. Choose "More info" and then "Run anyway".


UNINSTALL
---------

Start menu, right-click Modellvisaren, Uninstall. Like any other app.

Your IFC files lie where you keep them and are not touched. Uninstalling
removes the app's settings and its diagnostic log.
