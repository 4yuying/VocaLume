cmake_minimum_required(VERSION 3.24)
project(PlamoNative LANGUAGES C CXX)

if(NOT EXISTS "${LLAMA_SOURCE_DIR}/include/llama.h")
    message(FATAL_ERROR "Set LLAMA_SOURCE_DIR to the pinned llama.cpp checkout.")
endif()

set(CMAKE_POSITION_INDEPENDENT_CODE ON)
set(CMAKE_C_VISIBILITY_PRESET hidden)
set(CMAKE_CXX_VISIBILITY_PRESET hidden)
set(CMAKE_VISIBILITY_INLINES_HIDDEN ON)
set(BUILD_SHARED_LIBS OFF)
set(LLAMA_BUILD_COMMON OFF)
set(LLAMA_BUILD_TESTS OFF)
set(LLAMA_BUILD_TOOLS OFF)
set(LLAMA_BUILD_EXAMPLES OFF)
set(LLAMA_BUILD_SERVER OFF)
set(LLAMA_BUILD_APP OFF)
set(LLAMA_BUILD_MTMD OFF)
set(GGML_METAL OFF)
set(GGML_BLAS OFF)
set(GGML_OPENMP OFF)
set(GGML_NATIVE OFF)
set(GGML_CPU_REPACK OFF)
add_subdirectory("${LLAMA_SOURCE_DIR}" llama EXCLUDE_FROM_ALL)

add_library(PlamoNative SHARED PlamoNative.cpp PlamoNative.h module.modulemap)
target_compile_features(PlamoNative PRIVATE cxx_std_17)
target_link_libraries(PlamoNative PRIVATE llama)
# Limit exports to the adapter so Haas and PLaMo can each have a private ggml.
target_link_options(PlamoNative PRIVATE "LINKER:-exported_symbols_list,${CMAKE_CURRENT_SOURCE_DIR}/exports.txt")
set_source_files_properties(module.modulemap PROPERTIES MACOSX_PACKAGE_LOCATION Modules)
set_target_properties(PlamoNative PROPERTIES
    FRAMEWORK TRUE
    FRAMEWORK_VERSION A
    MACOSX_FRAMEWORK_IDENTIFIER org.vocalume.PlamoNative
    INSTALL_NAME_DIR "@rpath"
    BUILD_WITH_INSTALL_NAME_DIR ON
    PUBLIC_HEADER PlamoNative.h
)
