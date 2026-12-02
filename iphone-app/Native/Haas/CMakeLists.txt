cmake_minimum_required(VERSION 3.20)
project(VocaLumeHaas LANGUAGES C CXX)

if(NOT APPLE OR NOT EXISTS "${SPEECH_CPP_SOURCE}/include/speech.h")
    message(FATAL_ERROR "An Apple SDK and the pinned speech.cpp source are required")
endif()

add_subdirectory("${SPEECH_CPP_SOURCE}" speech EXCLUDE_FROM_ALL)

# Build the C API with just the FastConformer family used by Haas-ja.
get_target_property(speech_sources speech SOURCES)
list(FILTER speech_sources EXCLUDE REGEX "^src/engines/")
list(APPEND speech_sources "src/engines/fastconformer-engine.cpp")
set_property(TARGET speech PROPERTY SOURCES "${speech_sources}")
set_property(TARGET speech PROPERTY LINK_LIBRARIES fastconformer)
set_property(SOURCE "${SPEECH_CPP_SOURCE}/src/api/speech.cpp" TARGET_DIRECTORY speech
    PROPERTY COMPILE_DEFINITIONS SPEECH_FAMILY_FASTCONFORMER)

set_target_properties(speech PROPERTIES
    FRAMEWORK TRUE
    FRAMEWORK_VERSION A
    MACOSX_FRAMEWORK_IDENTIFIER app.vocalume.haasnative
    MACOSX_FRAMEWORK_BUNDLE_VERSION 1
    MACOSX_FRAMEWORK_SHORT_VERSION_STRING 1.0
    MACOSX_RPATH TRUE
    OUTPUT_NAME HaasNative
    PUBLIC_HEADER "${SPEECH_CPP_SOURCE}/include/speech.h")
